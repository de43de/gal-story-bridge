/**
 * gal_image_backends 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { ASSET_DIRS, listAssets } from '../lib/manifest.js'
import { COMFY_TEMPLATES, comfyProbe } from '../lib/imagegen.js'
import { httpProbe } from '../lib/httpprovider.js'
import { text, clip } from '../lib/toolkit.js'

export function registerImageBackends(ctx, shared) {
  const { settings, settingsStatus, Config } = shared
  ctx.tools.register({
    name: 'gal_image_backends',
    description:
      '探测可用的生图后端：本地 ComfyUI（在线状态、显存、可用 checkpoint）与已配置的生图 API，并列出工程里已有的图像资源。生图前先调用它确认后端可用。',
    parameters: {
      type: 'object',
      properties: {
        comfyUrl: { type: 'string', description: 'ComfyUI 地址，默认 http://127.0.0.1:8188；也可用环境变量 COMFYUI_URL。' },
        projectDir: { type: 'string', description: '可选。给了就一并返回该工程已有资源与可用的资源目录。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      // 关掉生图时不做任何探测（探测本身要等后端超时），只回报开关状态与当前配置
      if (settings.imageGenEnabled === false) {
        return clip({
          enabled: false,
          hint: 'AI 生图已在配置里关闭，所以没有探测后端。要生成图像就在「Gal 创作」页签或插件 Config 里打开「开启 AI 生图」。',
          settings: {
            comfyUrl: settings.comfyUrl,
            preferBackend: settings.preferBackend,
            imageApiBaseUrl: settings.imageApiBaseUrl || '(未填)',
            imageHttpPath: settings.imageHttpPath || '(未填)',
          },
        }, 4000)
      }

      const base = args.comfyUrl || settings.comfyUrl
      const comfy = await comfyProbe(base)
      const http = await httpProbe(settings.imageApiBaseUrl, settings.timeoutMs)
      const httpReady = Boolean(String(settings.imageHttpPath ?? '').trim())
      const payload = {
        comfyui: comfy,
        http: {
          online: http.online,
          status: http.status,
          reason: http.reason,
          baseUrl: settings.imageApiBaseUrl || undefined,
          ready: Boolean(settings.imageApiBaseUrl) && httpReady,
          path: settings.imageHttpPath || undefined,
          pick: settings.imageHttpPick || undefined,
          responseType: settings.imageHttpResponseType,
          missing: [
            settings.imageApiBaseUrl ? '' : 'imageApiBaseUrl',
            httpReady ? '' : 'imageHttpPath',
          ].filter(Boolean),
        },
        api: {
          configured: Boolean(settings.imageApiBaseUrl),
          baseUrl: settings.imageApiBaseUrl || undefined,
          model: settings.imageApiBaseUrl ? settings.imageApiModel : undefined,
          hasKey: Boolean(settings.imageApiKey),
          source: 'DSH 设置里的「Galgame 剧情桥」，其次环境变量 GAL_IMAGE_API_* / OPENAI_*',
        },
        settings: {
          comfyUrl: settings.comfyUrl,
          comfyTemplate: settings.comfyTemplate,
          comfyCheckpoint: settings.comfyCheckpoint || '(模板默认)',
          preferBackend: settings.preferBackend,
          timeoutMs: settings.timeoutMs,
        },
        templates: Object.entries(COMFY_TEMPLATES).map(([key, value]) => ({
          key,
          label: value.label,
          defaultSize: value.defaultSize,
        })),
        assetDirs: ASSET_DIRS,
        hint: comfy.online || (settings.imageApiBaseUrl && httpReady)
          ? undefined
          : '三条路挑一条：启动 ComfyUI；或填 imageApiBaseUrl + imageHttpPath + imageHttpBody + imageHttpPick 走通用 HTTP（本地 SD WebUI / Fooocus / 远端中转站都适用）；或只填 imageApiBaseUrl 按 OpenAI 兼容格式请求。',
      }
      if (args.projectDir) {
        try {
          payload.existing = await listAssets(args.projectDir)
        } catch (error) {
          payload.existing = { error: error.message }
        }
      }
      return clip(payload, 8000)
    },
  })
}
