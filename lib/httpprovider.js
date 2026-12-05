/**
 * 通用 HTTP 生图执行器。
 *
 * 代码里不出现任何厂商名字：请求怎么发、响应怎么取图，全由配置决定。
 *   method         GET / POST / PUT
 *   path           拼在 baseUrl 后面，支持 {{变量}}
 *   headers        JSON，值支持 {{变量}}（所以 Bearer、api-key、X-API-Key 都能表达）
 *   body           JSON 模板，支持 {{变量}}
 *   responseType   json（从响应里按 pick 取图）| binary（响应体就是图）
 *   pick           JSON 路径，如 data[0].b64_json
 *
 * 模板变量：prompt negative size width height n model key baseUrl seed
 */

/** 只在这几个变量上做类型保留，其余一律当字符串 */
const NUMERIC_VARS = new Set(['n', 'width', 'height', 'seed'])

/** 整串就是一个 {{var}} 时返回原始值，否则做文本替换 */
function substituteValue(value, vars) {
  if (typeof value !== 'string') {
    if (Array.isArray(value)) return value.map((item) => substituteValue(item, vars))
    if (value && typeof value === 'object') {
      const out = {}
      for (const [key, child] of Object.entries(value)) out[key] = substituteValue(child, vars)
      return out
    }
    return value
  }
  const exact = /^\{\{(\w+)\}\}$/u.exec(value.trim())
  if (exact) {
    const name = exact[1]
    if (!(name in vars)) return ''
    const raw = vars[name]
    if (NUMERIC_VARS.has(name)) {
      const num = Number(raw)
      return Number.isFinite(num) ? num : 0
    }
    return raw === undefined || raw === null ? '' : String(raw)
  }
  return value.replace(/\{\{(\w+)\}\}/gu, (_, name) => {
    const raw = vars[name]
    return raw === undefined || raw === null ? '' : String(raw)
  })
}

/**
 * 渲染 JSON 模板。模板本身合法 JSON 时走「解析 → 递归替换」，
 * 这样值里的引号不会破坏结构；不合法（例如裸写 "n":{{n}}）时退回文本替换并按需转义。
 */
export function renderTemplate(template, vars) {
  const raw = String(template ?? '').trim()
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    return JSON.stringify(substituteValue(parsed, vars))
  } catch {
    return raw.replace(/\{\{(\w+)\}\}/gu, (_, name) => {
      const value = vars[name]
      if (value === undefined || value === null) return ''
      const text = String(value)
      // 纯文本模式下没法确定上下文，把可能破坏 HTML/JSON 的字符转义掉
      return text.replace(/[\\"]/gu, (ch) => `\\${ch}`).replace(/\n/gu, '\\n')
    })
  }
}

/** 按 data[0].b64_json 这样的路径取值 */
export function pickPath(source, path) {
  const expr = String(path ?? '').trim()
  if (!expr || source === undefined || source === null) return undefined
  let current = source
  const tokens = expr.replace(/\[(\d+)\]/gu, '.$1').split('.').filter((token) => token !== '')
  for (const token of tokens) {
    if (current === undefined || current === null) return undefined
    if (Array.isArray(current)) {
      const index = Number(token)
      if (!Number.isInteger(index)) return undefined
      current = current[index]
      continue
    }
    if (typeof current !== 'object') return undefined
    current = current[token]
  }
  return current
}

/**
 * 把取到的字符串判断成图源：
 *   http(s)://        远端地址
 *   data:image/...    内联 base64
 *   纯 base64          直接解码
 */
export function resolveImageSource(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text) return null
  if (/^https?:\/\//iu.test(text)) return { kind: 'url', url: text }
  if (/^data:image\/[a-z0-9.+-]+;base64,/iu.test(text)) {
    return { kind: 'base64', data: text.slice(text.indexOf(',') + 1) }
  }
  // 纯 base64：足够长且不含空白
  if (text.length > 64 && !/\s/u.test(text) && /^[A-Za-z0-9+/=]+$/u.test(text)) {
    return { kind: 'base64', data: text }
  }
  return null
}

function joinUrl(baseUrl, path) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/u, '')
  const suffix = String(path ?? '').trim()
  if (!suffix) return base
  if (/^https?:\/\//iu.test(suffix)) return suffix
  return `${base}${suffix.startsWith('/') ? '' : '/'}${suffix}`
}

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

async function download(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`下载生成图失败（${response.status}）`)
  const buffer = Buffer.from(await response.arrayBuffer())
  const ext = /\.(png|jpe?g|webp|gif)/iu.exec(new URL(url).pathname)?.[1] ?? 'png'
  return { buffer, filename: `http-${Date.now()}.${ext}` }
}

/**
 * 轻量探测：只确认这个基址上有没有服务在听，不真的生图。
 * 4xx/5xx 也算「有服务」——很多生图端点根路径本来就没有路由。
 */
export async function httpProbe(baseUrl, timeoutMs) {
  const base = String(baseUrl ?? '').trim()
  if (!base) return { online: false, reason: '未配置 imageApiBaseUrl' }
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 5000) : 5000
  try {
    const response = await fetch(base, { method: 'GET', signal: AbortSignal.timeout(limit) })
    return { online: true, status: response.status }
  } catch (error) {
    return { online: false, reason: String(error?.message ?? error).slice(0, 160) }
  }
}

/**
 * 执行一次通用 HTTP 生图。
 * @returns {Promise<Array<{buffer: Buffer, filename: string}>>}
 */
export async function httpGenerate(options) {
  const baseUrl = String(options.baseUrl ?? '').trim()
  if (!baseUrl) throw new Error('没有配置生图 API 基址（imageApiBaseUrl）')

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 300000
  const count = Math.max(1, Math.min(4, Math.floor(options.count ?? 1)))
  const vars = {
    prompt: options.prompt ?? '',
    negative: options.negative ?? '',
    size: options.size ?? `${options.width ?? 1024}x${options.height ?? 1024}`,
    width: options.width ?? 1024,
    height: options.height ?? 1024,
    n: count,
    model: options.model ?? '',
    key: options.apiKey ?? '',
    baseUrl,
    seed: options.seed ?? '',
  }

  const method = String(options.method ?? 'POST').toUpperCase()
  const path = renderTemplate(options.path ?? '', vars)
  const headersText = renderTemplate(options.headers ?? '', vars)
  const bodyText = renderTemplate(options.body ?? '', vars)

  const headers = {}
  const parsedHeaders = parseJson(headersText)
  if (parsedHeaders && typeof parsedHeaders === 'object' && !Array.isArray(parsedHeaders)) {
    for (const [name, value] of Object.entries(parsedHeaders)) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        headers[name] = String(value)
      }
    }
  }
  // 没用 header 模板时，退回到最常见的 Bearer
  if (options.apiKey && !Object.keys(headers).some((name) => /^(authorization|api-key|x-api-key)$/iu.test(name))) {
    headers.authorization = `Bearer ${options.apiKey}`
  }
  if (method !== 'GET' && !Object.keys(headers).some((name) => /^content-type$/iu.test(name))) {
    headers['content-type'] = 'application/json'
  }

  const url = joinUrl(baseUrl, path)
  const init = { method, headers, signal: AbortSignal.timeout(timeoutMs) }
  if (method !== 'GET' && bodyText) init.body = bodyText

  const response = await fetch(url, init)
  const responseType = options.responseType === 'binary' ? 'binary' : 'json'

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`生图 API 报错（${response.status}）：${text.slice(0, 300) || response.statusText}`)
  }

  // 响应直接是图片
  const contentType = String(response.headers.get('content-type') ?? '')
  if (responseType === 'binary' || /^image\//iu.test(contentType)) {
    const buffer = Buffer.from(await response.arrayBuffer())
    const ext = (contentType.split('/')[1] ?? 'png').split('+')[0].replace('jpeg', 'jpg')
    return [{ buffer, filename: `http-${Date.now()}.${ext}` }]
  }

  const payload = await response.json().catch(() => undefined)
  if (payload === undefined) throw new Error('生图 API 返回的不是 JSON，也不是图片')

  const picked = pickPath(payload, options.pick)
  const sources = (Array.isArray(picked) ? picked : [picked])
    .map(resolveImageSource)
    .filter(Boolean)

  if (sources.length === 0) {
    throw new Error(
      `没能从响应里取到图片（pick = ${options.pick || '未填'}）。`
      + `响应顶层字段：${Object.keys(payload ?? {}).join(', ') || '（空）'}`,
    )
  }

  const out = []
  for (const source of sources.slice(0, count)) {
    if (source.kind === 'base64') {
      out.push({ buffer: Buffer.from(source.data, 'base64'), filename: `http-${Date.now()}.png` })
      continue
    }
    out.push(await download(source.url, timeoutMs))
  }
  return out
}
