/**
 * 生图后端：本地 ComfyUI（HTTP API）与 OpenAI 兼容的 images API。
 *
 * 两个后端都只负责「文字 → PNG/JPEG 缓冲区」，落盘与清单登记在 lib/manifest.js。
 *
 * ComfyUI 流程：
 *   POST /prompt            { prompt: <API 格式 workflow>, client_id }  → { prompt_id }
 *   GET  /history/<id>      轮询到 outputs 里出现 images
 *   GET  /view?filename=…   取二进制
 */

export const COMFY_TEMPLATES = {
  // Illustrious-XL（SDXL），832x1216，28 步
  sdxl: {
    label: 'Illustrious-XL (SDXL)',
    defaultSize: { width: 832, height: 1216 },
    workflow: {
      1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'Illustrious-XL-v1.1.safetensors' } },
      2: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['1', 1] } },
      3: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['1', 1] } },
      4: { class_type: 'EmptyLatentImage', inputs: { width: 832, height: 1216, batch_size: 1 } },
      5: {
        class_type: 'KSampler',
        inputs: {
          seed: 0,
          steps: 28,
          cfg: 6,
          sampler_name: 'euler_ancestral',
          scheduler: 'normal',
          denoise: 1,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['4', 0],
        },
      },
      6: { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      7: { class_type: 'SaveImage', inputs: { filename_prefix: 'gal', images: ['6', 0] } },
    },
  },
  // Z-Image-Turbo（GGUF），1024x1024，8 步，cfg 1
  zimage: {
    label: 'Z-Image-Turbo (GGUF)',
    defaultSize: { width: 1024, height: 1024 },
    workflow: {
      1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'z-image-turbo-Q4_K_M.gguf' } },
      2: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_3_4b_fp8_mixed.safetensors', type: 'lumina2', device: 'default' } },
      3: { class_type: 'VAELoader', inputs: { vae_name: 'ae.safetensors' } },
      4: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['2', 0] } },
      5: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['4', 0] } },
      6: { class_type: 'EmptySD3LatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
      7: { class_type: 'ModelSamplingAuraFlow', inputs: { shift: 3, model: ['1', 0] } },
      8: {
        class_type: 'KSampler',
        inputs: {
          seed: 0,
          steps: 8,
          cfg: 1,
          sampler_name: 'res_multistep',
          scheduler: 'simple',
          denoise: 1,
          model: ['7', 0],
          positive: ['4', 0],
          negative: ['5', 0],
          latent_image: ['6', 0],
        },
      },
      9: { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
      10: { class_type: 'SaveImage', inputs: { filename_prefix: 'gal', images: ['9', 0] } },
    },
  },
}

const NEGATIVE_DEFAULT =
  'worst quality, low quality, lowres, bad anatomy, bad hands, extra fingers, missing fingers, extra limbs, watermark, signature, text, jpeg artifacts, blurry, ugly, mutated, deformed'

export function defaultTemplate(name) {
  const key = typeof name === 'string' && COMFY_TEMPLATES[name] ? name : 'sdxl'
  return { key, ...COMFY_TEMPLATES[key] }
}

/**
 * 通用覆写：不依赖节点编号，按 class_type 与 KSampler 的连线找目标节点。
 */
export function patchWorkflow(source, options = {}) {
  const wf = JSON.parse(JSON.stringify(source))

  const find = (predicate) => Object.entries(wf).filter(([, node]) => predicate(node))
  const samplers = find((node) => typeof node?.class_type === 'string' && node.class_type.startsWith('KSampler'))

  // 正/负提示词：跟着 KSampler 的 positive / negative 连线走
  for (const [, sampler] of samplers) {
    const positiveId = sampler.inputs?.positive?.[0]
    const negativeId = sampler.inputs?.negative?.[0]
    if (positiveId && wf[positiveId]?.class_type === 'CLIPTextEncode' && options.prompt) {
      wf[positiveId].inputs.text = options.prompt
    }
    if (negativeId && wf[negativeId]?.class_type === 'CLIPTextEncode') {
      wf[negativeId].inputs.text = options.negative ?? NEGATIVE_DEFAULT
    }
    if (Number.isFinite(options.seed)) sampler.inputs.seed = Math.floor(options.seed)
    else if (sampler.inputs && (sampler.inputs.seed === 0 || sampler.inputs.seed === undefined)) {
      sampler.inputs.seed = Math.floor(Math.random() * 1e15)
    }
    if (Number.isFinite(options.steps)) sampler.inputs.steps = Math.floor(options.steps)
    if (Number.isFinite(options.cfg)) sampler.inputs.cfg = options.cfg
    if (typeof options.samplerName === 'string' && options.samplerName.trim()) {
      sampler.inputs.sampler_name = options.samplerName.trim()
    }
    if (typeof options.scheduler === 'string' && options.scheduler.trim()) {
      sampler.inputs.scheduler = options.scheduler.trim()
    }
  }

  // 尺寸：EmptyLatentImage / EmptySD3LatentImage
  if (Number.isFinite(options.width) && Number.isFinite(options.height)) {
    for (const [, node] of find((n) => typeof n?.class_type === 'string' && n.class_type.startsWith('Empty'))) {
      node.inputs.width = Math.floor(options.width / 8) * 8
      node.inputs.height = Math.floor(options.height / 8) * 8
    }
  }

  // 模型名
  if (typeof options.checkpoint === 'string' && options.checkpoint.trim()) {
    for (const [, node] of find((n) => n?.class_type === 'CheckpointLoaderSimple')) {
      node.inputs.ckpt_name = options.checkpoint.trim()
    }
  }
  if (typeof options.unet === 'string' && options.unet.trim()) {
    for (const [, node] of find((n) => n?.class_type === 'UnetLoaderGGUF')) {
      node.inputs.unet_name = options.unet.trim()
    }
  }

  // 输出前缀
  for (const [, node] of find((n) => n?.class_type === 'SaveImage')) {
    node.inputs.filename_prefix = options.prefix ?? 'gal'
  }

  return wf
}

function joinUrl(base, path) {
  return `${String(base).replace(/\/+$/u, '')}${path}`
}

/** 探测 ComfyUI：在线状态、可用 checkpoint、显存 */
export async function comfyProbe(baseUrl, { timeoutMs = 5000 } = {}) {
  const base = baseUrl || 'http://127.0.0.1:8188'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const stats = await fetch(joinUrl(base, '/system_stats'), { signal: controller.signal }).then((r) => r.json())
    let checkpoints = []
    try {
      const info = await fetch(joinUrl(base, '/object_info/CheckpointLoaderSimple'), { signal: controller.signal }).then((r) => r.json())
      checkpoints = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] ?? []
    } catch {
      /* 拿不到就留空 */
    }
    const device = Array.isArray(stats?.devices) ? stats.devices[0] : undefined
    return {
      online: true,
      baseUrl: base,
      comfyVersion: stats?.system?.comfyui_version,
      python: stats?.system?.python_version,
      device: device ? {
        name: device.name,
        type: device.type,
        vramTotalMb: Math.round((device.vram_total ?? 0) / 1024 / 1024),
        vramFreeMb: Math.round((device.vram_free ?? 0) / 1024 / 1024),
      } : undefined,
      checkpoints,
    }
  } catch (error) {
    return { online: false, baseUrl: base, error: error.name === 'AbortError' ? 'timeout' : error.message }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 用 ComfyUI 生成一张图。
 * @returns {Promise<{buffer:Buffer, filename:string, seed:number}>}
 */
export async function comfyGenerate(options) {
  const base = options.baseUrl || 'http://127.0.0.1:8188'
  const workflow = patchWorkflow(options.workflow, options)
  const clientId = `gal-story-bridge-${Date.now()}`
  const timeoutMs = options.timeoutMs ?? 300000
  const deadline = Date.now() + timeoutMs

  const queued = await fetch(joinUrl(base, '/prompt'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 60000)),
  }).then(async (response) => {
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      const detail = body?.error?.message ?? body?.error ?? response.statusText
      const nodeDetail = body?.node_errors ? ` | node_errors: ${JSON.stringify(body.node_errors).slice(0, 400)}` : ''
      throw new Error(`ComfyUI 拒绝了工作流（${response.status}）：${typeof detail === 'string' ? detail : JSON.stringify(detail)}${nodeDetail}`)
    }
    return body
  })

  const promptId = queued?.prompt_id
  if (!promptId) throw new Error(`ComfyUI 没有返回 prompt_id：${JSON.stringify(queued).slice(0, 300)}`)

  let images = []
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700))
    let history
    try {
      history = await fetch(joinUrl(base, `/history/${promptId}`), {
        signal: AbortSignal.timeout(Math.min(timeoutMs, 15000)),
      }).then((r) => r.json())
    } catch {
      // 单次查询失败（含超时）不该整轮报废，继续等
      continue
    }
    const record = history?.[promptId]
    if (!record) continue
    if (record.status?.status_str === 'error') {
      const messages = JSON.stringify(record.status?.messages ?? {}).slice(0, 500)
      throw new Error(`ComfyUI 执行失败：${messages}`)
    }
    for (const output of Object.values(record.outputs ?? {})) {
      if (Array.isArray(output?.images)) {
        images.push(...output.images.filter((image) => image?.type === 'output' || image?.type === undefined))
      }
    }
    if (images.length > 0) break
  }

  if (images.length === 0) throw new Error(`ComfyUI 在 ${Math.round(timeoutMs / 1000)}s 内没有产出图像`)

  const image = images[0]
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  })
  const response = await fetch(joinUrl(base, `/view?${query.toString()}`), {
    signal: AbortSignal.timeout(Math.min(timeoutMs, 60000)),
  })
  if (!response.ok) throw new Error(`取图失败（${response.status}）`)
  const buffer = Buffer.from(await response.arrayBuffer())

  const seed = Object.values(workflow).find((node) => node?.class_type?.startsWith('KSampler'))?.inputs?.seed
  return { buffer, filename: image.filename, seed, promptId, workflow }
}

/**
 * 拼出 images/generations 的地址。
 * base 已经带版本段（/v1、/v3、/api/paas/v4 …）就只补尾巴，否则补 /v1。
 */
export function imagesEndpoint(baseUrl) {
  const trimmed = String(baseUrl ?? '').trim().replace(/\/+$/u, '')
  if (!trimmed) return ''
  // 末段是 v1 / v1beta / v3 这类版本号，或路径里已出现 /v1/ 形式
  const hasVersion = /\/(v\d+[a-z0-9]*)(\/|$)/iu.test(trimmed)
  return `${trimmed}${hasVersion ? '' : '/v1'}/images/generations`
}

/**
 * OpenAI 兼容的 images API。
 * @returns {Promise<{buffer:Buffer, filename:string}[]>}
 */
export async function apiGenerate(options) {
  const url = imagesEndpoint(options.baseUrl)
  if (!url) throw new Error('没有配置生图 API 地址')

  const body = {
    model: options.model || 'gpt-image-1',
    prompt: options.prompt,
    n: Math.max(1, Math.min(4, Math.floor(options.count ?? 1))),
    size: options.size || '1024x1024',
  }
  if (options.apiFormat !== 'plain') body.response_format = 'b64_json'

  const headers = { 'content-type': 'application/json' }
  if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 300000
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = payload?.error?.message ?? payload?.error ?? response.statusText
    throw new Error(`生图 API 报错（${response.status}）：${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 300)}`)
  }

  const items = Array.isArray(payload?.data) ? payload.data : []
  if (items.length === 0) throw new Error(`生图 API 没有返回图像：${JSON.stringify(payload).slice(0, 300)}`)

  const out = []
  for (const item of items) {
    if (typeof item?.b64_json === 'string' && item.b64_json) {
      out.push({ buffer: Buffer.from(item.b64_json, 'base64'), filename: `api-${Date.now()}.png` })
      continue
    }
    if (typeof item?.url === 'string' && item.url) {
      const image = await fetch(item.url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!image.ok) throw new Error(`下载生成图失败（${image.status}）`)
      const ext = /\.(png|jpe?g|webp)/iu.exec(new URL(item.url).pathname)?.[1] ?? 'png'
      out.push({ buffer: Buffer.from(await image.arrayBuffer()), filename: `api-${Date.now()}.${ext}` })
      continue
    }
  }
  if (out.length === 0) throw new Error('生图 API 返回里没有 b64_json 也没有 url')
  return out
}

export { NEGATIVE_DEFAULT }
