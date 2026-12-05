/**
 * gal_gen_image 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { KIND_DIR, saveAsset } from '../lib/manifest.js'
import { defaultTemplate, comfyProbe, comfyGenerate, apiGenerate, NEGATIVE_DEFAULT } from '../lib/imagegen.js'
import { generateImages } from '../lib/httpprovider.js'
import { text, clip, withIndex } from '../lib/toolkit.js'

/**
 * auto 模式每出一张图都要先探 ComfyUI；连续生成 N 张就是 N 次等待。
 * 探测结果短期复用，失败结果同样缓存（端口被过滤时单次探测要等 5s）。
 */
const PROBE_TTL_MS = 30000
const probeCache = new Map()

async function probeComfy(baseUrl) {
  const key = String(baseUrl ?? '')
  const cached = probeCache.get(key)
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.value
  const value = await comfyProbe(baseUrl)
  probeCache.set(key, { at: Date.now(), value })
  return value
}

export function registerGenImage(ctx, shared) {
  const { settings, settingsStatus, Config } = shared
  ctx.tools.register({
    name: 'gal_gen_image',
    description:
      '生成图像素材并直接落进 LetsGal 工程：按 kind 写进 assets 的对应白名单目录，登记进 assets/.manifest.json（MD5 键），Studio 里立刻可选。支持本地 ComfyUI 与 OpenAI 兼容的生图 API。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'LetsGal 工程目录绝对路径（必须已有 project.json）。' },
        prompt: { type: 'string', description: '正向提示词。' },
        kind: {
          type: 'string',
          enum: ['background', 'character', 'cg', 'ui', 'particle', 'transition', 'dynamic'],
          description: '素材类型，决定落进哪个目录：background/cg → backgrounds，character → characters，其余同名目录。默认 background。',
        },
        name: { type: 'string', description: '文件名（不含目录）。不给就按「类型-表情-时间戳」命名。' },
        expression: { type: 'string', description: '角色表情名。给了就参与默认文件名（character-动摇-<时间戳>.png），方便在 Studio 里按表情挑立绘。' },
        negative: { type: 'string', description: '负向提示词，仅 ComfyUI 生效。不给就用内置默认负词。' },
        width: { type: 'number', description: '宽。默认按类型：background/cg 1920、character 1024，高按模板比例。' },
        height: { type: 'number', description: '高。默认 background/cg 1080、character 1536。' },
        backend: {
          type: 'string',
          enum: ['auto', 'comfyui', 'http', 'api'],
          description: 'auto 默认：ComfyUI 在线就用它，否则按已配置的 HTTP / OpenAI 兼容后端。',
        },
        template: {
          type: 'string',
          enum: ['sdxl', 'zimage'],
          description: 'ComfyUI 工作流模板：sdxl（832x1216，28 步）或 zimage（1024x1024，8 步）。默认 sdxl。checkpoint 用 Config 的 comfyCheckpoint 指定。',
        },
        seed: { type: 'number', description: '随机种子。不给就随机。' },
        steps: { type: 'number', description: '采样步数，覆盖模板默认值。' },
        cfg: { type: 'number', description: 'CFG，覆盖模板默认值。' },
        checkpoint: { type: 'string', description: 'ComfyUI checkpoint 文件名，覆盖模板默认值。' },
        count: { type: 'number', description: '生成张数，默认 1，最多 4。' },
        comfyUrl: { type: 'string', description: 'ComfyUI 地址，默认 http://127.0.0.1:8188。' },
        apiBaseUrl: { type: 'string', description: '生图 API 基址，覆盖环境变量。' },
        apiKey: { type: 'string', description: '生图 API 密钥，覆盖环境变量。' },
        apiModel: { type: 'string', description: '生图 API 模型名，覆盖环境变量。' },
        timeoutMs: { type: 'number', description: '单张超时毫秒，默认 300000。' },
      },
      required: ['projectDir', 'prompt'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      // 总开关：关掉时立刻返回，不探测、不联网、不写 assets
      if (settings.imageGenEnabled === false) {
        return JSON.stringify({
          error: 'AI 生图已关闭',
          enabled: false,
          hint: '在「Gal 创作」页签或插件 Config 里打开「开启 AI 生图」后再调用。关闭期间不要重复尝试本工具，直接产出剧情结构即可。',
        }, null, 2)
      }

      const kind = args.kind ?? 'background'
      const dirName = KIND_DIR[kind]
      if (!dirName) return `kind「${kind}」没有对应的资源目录。可用：${Object.keys(KIND_DIR).join(', ')}`

      const count = Math.max(1, Math.min(4, Math.floor(args.count ?? 1)))
      const comfyUrl = args.comfyUrl || settings.comfyUrl
      const api = {
        baseUrl: args.apiBaseUrl || settings.imageApiBaseUrl,
        apiKey: args.apiKey || settings.imageApiKey,
        model: args.apiModel || settings.imageApiModel,
      }

      let backend = args.backend ?? settings.preferBackend ?? 'auto'
      let comfy = null
      if (backend === 'auto' || backend === 'comfyui') {
        comfy = await probeComfy(comfyUrl)
        if (backend === 'auto') {
          backend = comfy.online
            ? 'comfyui'
            : (api.baseUrl ? (String(settings.imageHttpPath ?? '').trim() ? 'http' : 'api') : '')
        }
        if (!backend) {
          return JSON.stringify({
            error: '没有可用的生图后端',
            comfyui: comfy,
            hint: '三条路挑一条：① 启动 ComfyUI（comfyUrl）；② 填 imageApiBaseUrl + imageHttpPath + imageHttpBody + imageHttpPick，任何本地或远端的 HTTP 生图服务都能用（SD WebUI、Fooocus、中转站…）；③ 只填 imageApiBaseUrl 则按 OpenAI 兼容格式请求。',
          }, null, 2)
        }
      }
      if (backend === 'comfyui' && !comfy) {
        comfy = await probeComfy(comfyUrl)
        if (!comfy.online) return JSON.stringify({ error: 'ComfyUI 没有响应', comfyui: comfy }, null, 2)
      }

      const template = defaultTemplate(args.template ?? settings.comfyTemplate)
      const width = Number.isFinite(args.width) ? args.width : (kind === 'background' || kind === 'cg' ? 1920 : 1024)
      const height = Number.isFinite(args.height) ? args.height : (kind === 'background' || kind === 'cg' ? 1080 : 1536)

      const saved = []
      const errors = []
      const stamp = Date.now()
      // 表情参与默认文件名，这样同一角色不同表情的立绘一眼能分出来
      const expressionTag = typeof args.expression === 'string' && args.expression.trim() ? args.expression.trim() : ''
      const assetStem = expressionTag ? `${kind}-${expressionTag}` : kind
      try {
        if (backend === 'api' || backend === 'http') {
          const images = backend === 'http'
            ? await generateImages({
              mode: settings.imageHttpMode,
              baseUrl: api.baseUrl,
              apiKey: api.apiKey,
              model: api.model,
              prompt: args.prompt,
              negative: args.negative,
              count,
              width: Math.round(width),
              height: Math.round(height),
              size: `${Math.round(width)}x${Math.round(height)}`,
              seed: args.seed,
              timeoutMs: args.timeoutMs ?? settings.timeoutMs,
              method: settings.imageHttpMethod,
              path: settings.imageHttpPath,
              headers: settings.imageHttpHeaders,
              body: settings.imageHttpBody,
              responseType: settings.imageHttpResponseType,
              pick: settings.imageHttpPick,
              responsePick: settings.imageHttpResponsePick,
              pollPath: settings.imageHttpPollPath,
              pollInterval: settings.imageHttpPollInterval,
              imagePick: settings.imageHttpImagePick,
              imagePath: settings.imageHttpImagePath,
            })
            : await apiGenerate({
              baseUrl: api.baseUrl,
              apiKey: api.apiKey,
              model: api.model,
              prompt: args.prompt,
              count,
              size: `${Math.round(width)}x${Math.round(height)}`,
              timeoutMs: args.timeoutMs ?? settings.timeoutMs,
            })
          let index = 0
          for (const image of images) {
            index += 1
            const name = args.name
              ? (images.length > 1 ? withIndex(args.name, index) : args.name)
              : `${assetStem}-${stamp}${images.length > 1 ? `-${index}` : ''}`
            const record = await saveAsset(args.projectDir, { kind, dir: dirName, name, buffer: image.buffer })
            saved.push(record)
          }
        } else {
          for (let index = 1; index <= count; index += 1) {
            const name = args.name
              ? (count > 1 ? withIndex(args.name, index) : args.name)
              : `${assetStem}-${stamp}${count > 1 ? `-${index}` : ''}`
            const result = await comfyGenerate({
              baseUrl: comfyUrl,
              workflow: template.workflow,
              prompt: args.prompt,
              negative: args.negative ?? NEGATIVE_DEFAULT,
              width,
              height,
              seed: Number.isFinite(args.seed) ? args.seed + (index - 1) : undefined,
              steps: args.steps,
              cfg: args.cfg,
              checkpoint: args.checkpoint || settings.comfyCheckpoint || undefined,
              prefix: `gal_${kind}_${stamp}`,
              timeoutMs: args.timeoutMs ?? settings.timeoutMs,
            })
            const record = await saveAsset(args.projectDir, { kind, dir: dirName, name, buffer: result.buffer })
            saved.push({ ...record, seed: result.seed })
          }
        }
      } catch (error) {
        errors.push(error.message)
      }

      return clip({
        backend,
        template: backend === 'comfyui' ? template.key : undefined,
        size: `${Math.round(width)}x${Math.round(height)}`,
        saved: saved.map((item) => ({
          path: item.relativePath,
          hash: item.hash,
          size: item.size,
          seed: item.seed,
          replaced: item.replaced,
          abs: item.fullPath,
        })),
        errors: errors.length > 0 ? errors : undefined,
        next: saved.length > 0
          ? 'Studio 若已打开工程，切回它会重扫 assets；或者重新打开工程即可在资源面板看到。'
          : undefined,
      }, 6000)
    },
  })
}
