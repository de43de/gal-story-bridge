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

/**
 * 按 data[0].b64_json 这样的路径取值。
 * 支持 * 通配：outputs.*.images[0] 会把每个 outputs 值的 images[0] 收集成数组。
 */
export function pickPath(source, path) {
  const expr = String(path ?? '').trim()
  if (!expr || source === undefined || source === null) return undefined
  let current = source
  const tokens = expr.replace(/\[(\d+)\]/gu, '.$1').split('.').filter((token) => token !== '')
  for (const token of tokens) {
    if (current === undefined || current === null) return undefined
    if (token === '*') {
      // 通配：剩下的路径对每个子值求值，结果摊平成数组
      const rest = tokens.slice(tokens.indexOf(token) + 1).join('.')
      const values = Array.isArray(current)
        ? current
        : (typeof current === 'object' ? Object.values(current) : [])
      const collected = values
        .map((item) => (rest ? pickPath(item, rest) : item))
        .flatMap((item) => (Array.isArray(item) ? item : [item]))
        .filter((item) => item !== undefined && item !== null)
      return collected.length > 0 ? collected : undefined
    }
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

/** 模板变量：once 与 poll 两条路径共用，避免各写一份走偏 */
function buildVars(options, baseUrl, count) {
  return {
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
}

/** 请求头：模板优先，其次按最常见的方式兜底 */
function buildHeaders(options, vars, method) {
  const headers = {}
  const parsed = parseJson(renderTemplate(options.headers ?? '', vars))
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [name, value] of Object.entries(parsed)) {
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
  return headers
}

/**
 * 轮询时这些 4xx 表示「任务还没好」，可以继续等；
 * 其余 4xx（400/401/403/405…）说明路径或鉴权不对，继续空转只会把填错伪装成超时。
 */
const RETRYABLE_POLL_STATUS = new Set([404, 408, 425, 429])
/** 连续这么多次轮询拿不到可用响应就判错，别耗到 deadline */
const MAX_POLL_FAILURES = 8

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
  const vars = buildVars(options, baseUrl, count)

  const method = String(options.method ?? 'POST').toUpperCase()
  const path = renderTemplate(options.path ?? '', vars)
  const bodyText = renderTemplate(options.body ?? '', vars)
  const headers = buildHeaders(options, vars, method)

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 提交 + 轮询模式：适合「先提交任务拿 id，再轮询取结果」的服务。
 * 这条路径同样不含任何厂商名字——提交路径、id 取值、轮询路径、取图路径全部来自配置。
 *
 *   imageHttpPath       /prompt                   提交
 *   imageHttpPick       prompt_id                 从提交响应里取任务 id
 *   imageHttpPollPath   /history/{{id}}           轮询
 *   imageHttpImagePick  outputs.*.images[0]       从轮询结果里取图条目
 *   imageHttpImagePath  /view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}
 */
export async function httpPollGenerate(options) {
  const baseUrl = String(options.baseUrl ?? '').trim()
  if (!baseUrl) throw new Error('没有配置生图端点基址（imageApiBaseUrl）')

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 300000
  const interval = Number.isFinite(options.pollInterval) && options.pollInterval > 0 ? options.pollInterval : 800
  const count = Math.max(1, Math.min(4, Math.floor(options.count ?? 1)))
  const vars = buildVars(options, baseUrl, count)

  const method = String(options.method ?? 'POST').toUpperCase()
  const headers = buildHeaders(options, vars, method)

  // 1) 提交
  const submitUrl = joinUrl(baseUrl, renderTemplate(options.path ?? '', vars))
  const submitInit = { method, headers, signal: AbortSignal.timeout(timeoutMs) }
  const bodyText = renderTemplate(options.body ?? '', vars)
  if (method !== 'GET' && bodyText) submitInit.body = bodyText
  const submitResponse = await fetch(submitUrl, submitInit)
  if (!submitResponse.ok) {
    const text = await submitResponse.text().catch(() => '')
    throw new Error(`提交生图任务失败（${submitResponse.status}）：${text.slice(0, 300)}`)
  }
  const submitPayload = await submitResponse.json().catch(() => undefined)
  const taskId = pickPath(submitPayload, options.responsePick)
  if (!taskId && options.pollPath) {
    throw new Error(`提交成功但没取到任务 id（responsePick = ${options.responsePick || '未填'}）。响应字段：${Object.keys(submitPayload ?? {}).join(', ')}`)
  }

  // 没有轮询路径时，直接把提交响应当结果
  if (!options.pollPath) {
    const direct = pickPath(submitPayload, options.imagePick)
    return await collectImages(direct, options, baseUrl, timeoutMs, count)
  }

  // 2) 轮询
  // imagePick 也过一遍模板：有的服务把结果挂在任务 id 下面，写 {{id}}.outputs.*.images[0] 就能取到
  const imagePick = renderTemplate(options.imagePick ?? '', { ...vars, id: taskId })
  const deadline = Date.now() + timeoutMs
  let lastPayload
  let lastStatus
  let failures = 0
  const fail = (reason) => {
    failures += 1
    if (failures < MAX_POLL_FAILURES) return
    throw new Error(
      `${reason}；已连续失败 ${failures} 次，停止轮询。检查 imageHttpPollPath = ${options.pollPath ?? '（未填）'}`,
    )
  }
  while (Date.now() < deadline) {
    await sleep(interval)
    const pollUrl = joinUrl(baseUrl, renderTemplate(options.pollPath, { ...vars, id: taskId }))
    let response
    try {
      response = await fetch(pollUrl, { headers, signal: AbortSignal.timeout(Math.min(timeoutMs, 30000)) })
    } catch (error) {
      fail(`轮询请求失败（${error?.name === 'TimeoutError' ? '超时' : String(error?.message ?? error)}）`)
      continue
    }
    if (!response.ok) {
      lastStatus = response.status
      if (response.status >= 400 && response.status < 500 && !RETRYABLE_POLL_STATUS.has(response.status)) {
        const text = await response.text().catch(() => '')
        throw new Error(
          `轮询路径返回 ${response.status}：${String(text).slice(0, 200) || response.statusText}。`
          + `这通常不是「还没好」，而是 imageHttpPollPath = ${options.pollPath ?? '（未填）'} 填错或缺少鉴权头。`,
        )
      }
      fail(`轮询返回 ${response.status}`)
      continue
    }
    failures = 0
    lastPayload = await response.json().catch(() => undefined)
    const picked = pickPath(lastPayload, imagePick)
    if (picked !== undefined && picked !== null) {
      const list = Array.isArray(picked) ? picked : [picked]
      if (list.length > 0 && list.every((item) => item !== null && item !== undefined)) {
        return await collectImages(list, options, baseUrl, timeoutMs, count)
      }
    }
  }
  const tail = lastStatus !== undefined ? `最后一次轮询状态 ${lastStatus}，` : ''
  throw new Error(`轮询超时（${Math.round(timeoutMs / 1000)}s），任务 ${taskId} 仍未产出图片。${tail}最后响应字段：${Object.keys(lastPayload ?? {}).join(', ') || '（空）'}`)
}

/** 把取到的图条目（字符串或 {filename,...}）变成文件 */
async function collectImages(picked, options, baseUrl, timeoutMs, count) {
  if (picked === undefined || picked === null) throw new Error(`没取到图片条目（imagePick = ${options.imagePick || '未填'}）`)
  const list = (Array.isArray(picked) ? picked : [picked]).slice(0, count)
  const out = []
  for (const item of list) {
    const direct = resolveImageSource(item)
    if (direct) {
      if (direct.kind === 'base64') {
        out.push({ buffer: Buffer.from(direct.data, 'base64'), filename: `http-${Date.now()}.png` })
      } else {
        out.push(await download(direct.url, timeoutMs))
      }
      continue
    }
    if (item && typeof item === 'object' && options.imagePath) {
      const relative = renderTemplate(options.imagePath, {
        ...item,
        filename: item.filename ?? item.name ?? '',
        subfolder: item.subfolder ?? '',
        type: item.type ?? '',
      })
      out.push(await download(joinUrl(baseUrl, relative), timeoutMs))
      continue
    }
    throw new Error('取到了图片条目，但既不是路径/地址，也没配 imageHttpImagePath 去拼下载地址')
  }
  return out
}

/** 统一入口：按 mode 分派 */
export async function generateImages(options) {
  return options.mode === 'poll' ? httpPollGenerate(options) : httpGenerate(options)
}
