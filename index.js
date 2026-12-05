/**
 * @local/gal-story-bridge
 *
 * 把聊天内容 / 聊天记录变成 galgame 剧情树，并直接写成 LetsGal Studio 能打开
 * 的工程目录（只处理剧情树，不处理图片与音频素材）。
 *
 * 三个工具：
 *   gal_chat_parse    读聊天记录（文件 / 原文 / 当前会话），还原成说话人轮次
 *   gal_story_build   把剧情树编译成 LetsGal 工程（新建或追加章节）
 *   gal_project_check 校验工程结构与 fragment / character 引用完整性
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseChatLog, toScriptText } from './lib/chatlog.js'
import { sessionTurns } from './lib/session.js'
import { compileTree } from './lib/tree.js'
import { createProject, addChapter, validateProject, describeProject, readCharacters } from './lib/project.js'
import { renderPreview, renderStoryboard } from './lib/preview.js'
import { ASSET_DIRS, KIND_DIR, saveAsset, listAssets } from './lib/manifest.js'
import {
  readDraft,
  appendTurns,
  draftStats,
  draftReadiness,
  draftToTree,
  clearDraft,
  draftPath,
  DRAFT_DIR,
} from './lib/draft.js'
import {
  COMFY_TEMPLATES,
  defaultTemplate,
  comfyProbe,
  comfyGenerate,
  apiGenerate,
  NEGATIVE_DEFAULT,
} from './lib/imagegen.js'
import { generateImages, httpProbe } from './lib/httpprovider.js'

export const name = 'gal-story-bridge'
/** tools 与 settings 都是硬依赖：settings 用来把 Config 注册进设置系统（客户端才读得到） */
export const inject = ['tools', 'settings']

/**
 * 找装着 schemastery 的 profile 目录。
 * 不依赖 DSH_PROFILE_DIR（Host 进程里常常没设），直接按 DSH 的约定位置扫 ~/.dsh/profiles/<name>。
 */
function findProfileWithSchemastery() {
  const base = join(homedir(), '.dsh', 'profiles')
  try {
    for (const name of readdirSync(base)) {
      const candidate = join(base, name)
      if (existsSync(join(candidate, 'node_modules', '@deepseek-ai', 'schemastery', 'package.json'))) {
        return candidate
      }
    }
  } catch {
    /* 没有 ~/.dsh/profiles 时走后面的候选 */
  }
  return ''
}

/**
 * Config 用 @deepseek-ai/schemastery（DSH 的 Config 投影只认这个格式；zod 会被判 unsupported，
 * 结果是整个插件行不激活）。本插件 link 到工作区，按真实路径找不到 profile 的 node_modules，
 * 所以按「确定存在的宿主位置」逐个尝试：
 *   1. 扫 ~/.dsh/profiles/* 找到真的装着 schemastery 的那个
 *   2. 环境变量 DSH_PROFILE_DIR
 *   3. DSH 自己的安装目录（<exe>/resources/app.asar/dsh/node_modules）
 *   4. DSH_HOME / 当前工作目录
 */
function loadSchemastery() {
  const seeds = []

  const profileDir = findProfileWithSchemastery()
  if (profileDir) seeds.push(join(profileDir, 'package.json'))
  if (process.env.DSH_PROFILE_DIR) seeds.push(join(process.env.DSH_PROFILE_DIR, 'package.json'))

  const exeDir = typeof process.execPath === 'string' ? dirname(process.execPath) : ''
  if (exeDir) {
    seeds.push(join(exeDir, 'resources', 'app.asar', 'dsh', 'node_modules', 'package.json'))
    seeds.push(join(exeDir, 'resources', 'app', 'dsh', 'node_modules', 'package.json'))
    seeds.push(join(exeDir, 'resources', 'app.asar', 'node_modules', 'package.json'))
  }

  if (process.env.DSH_HOME) seeds.push(join(process.env.DSH_HOME, 'package.json'))
  seeds.push(join(process.cwd(), 'package.json'))

  for (const seed of seeds) {
    try {
      return createRequire(seed)('@deepseek-ai/schemastery')
    } catch {
      /* 换下一个种子 */
    }
  }
  return null
}

const z = loadSchemastery()

/**
 * 设置面板里的配置项。
 *
 * 每个字段都必须 `.volatile()`：DSH 的 settings.describe() 会经过 volatileForm()，
 * 它只保留 volatile 字段；一个 volatile 字段都没有的 Config 会被整个跳过，
 * 于是 client 端 settings.describe() 永远看不到这个插件。
 * volatile 字段支持原地更新，读值时走 `.get()`。
 */
export const Config = z
  ? z.object({
    comfyUrl: z.string().default('http://127.0.0.1:8188').description('本地 ComfyUI 地址').volatile(),
    comfyTemplate: z.union(['sdxl', 'zimage']).default('sdxl').description('ComfyUI 工作流模板').volatile(),
    comfyCheckpoint: z.string().default('').description('checkpoint 文件名，留空用模板默认').volatile(),
    imageApiBaseUrl: z.string().default('').description('生图端点基址——本地或远端都填这里（ComfyUI 例外，它有单独的 comfyUrl）').volatile(),
    imageApiKey: z.string().default('').description('生图 API 密钥').volatile(),
    imageApiModel: z.string().default('gpt-image-1').description('生图 API 模型名').volatile(),
    preferBackend: z.union(['auto', 'comfyui', 'http']).default('auto').description('默认生图后端').volatile(),
    timeoutMs: z.natural().default(300000).description('单张出图超时（毫秒）').volatile(),
    // —— 通用 HTTP 后端：不含任何厂商名字，请求形状全由这几项决定 ——
    imageHttpMode: z.union(['once', 'poll']).default('once').description('once = 一次请求直接返回图；poll = 先提交拿 id 再轮询取结果（ComfyUI 这类）').volatile(),
    imageHttpMethod: z.union(['POST', 'GET', 'PUT']).default('POST').description('HTTP 方法').volatile(),
    imageHttpPath: z.string().default('').description('提交路径，如 /images/generations 或 /prompt').volatile(),
    imageHttpHeaders: z.string().default('').description('请求头 JSON 模板，如 {"Authorization":"Bearer {{key}}"}').volatile(),
    imageHttpBody: z.string().default('').description('请求体 JSON 模板，如 {"prompt":"{{prompt}}","n":{{n}}}').volatile(),
    imageHttpResponseType: z.union(['json', 'binary']).default('json').description('响应类型：json 按 pick 取图，binary 直接当图片').volatile(),
    imageHttpPick: z.string().default('').description('once 模式的取图路径，如 data[0].b64_json').volatile(),
    imageHttpResponsePick: z.string().default('').description('poll 模式：从提交响应里取任务 id 的路径，如 prompt_id').volatile(),
    imageHttpPollPath: z.string().default('').description('poll 模式：轮询路径，如 /history/{{id}}').volatile(),
    imageHttpPollInterval: z.natural().default(800).description('poll 模式：轮询间隔（毫秒）').volatile(),
    imageHttpImagePick: z.string().default('').description('poll 模式：从轮询结果取图条目，如 {{id}}.outputs.*.images[0]').volatile(),
    imageHttpImagePath: z.string().default('').description('poll 模式：由图条目拼下载地址，如 /view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}').volatile(),
  })
  : undefined

const DEFAULT_CONFIG = {
  comfyUrl: 'http://127.0.0.1:8188',
  comfyTemplate: 'sdxl',
  comfyCheckpoint: '',
  imageApiBaseUrl: '',
  imageApiKey: '',
  imageApiModel: 'gpt-image-1',
  preferBackend: 'auto',
  timeoutMs: 300000,
  imageHttpMode: 'once',
  imageHttpMethod: 'POST',
  imageHttpPath: '',
  imageHttpHeaders: '',
  imageHttpBody: '',
  imageHttpResponseType: 'json',
  imageHttpPick: '',
  imageHttpResponsePick: '',
  imageHttpPollPath: '',
  imageHttpPollInterval: 800,
  imageHttpImagePick: '',
  imageHttpImagePath: '',
}

/** apply 期间记录设置系统注册的结果，供 gal_settings_probe 诊断 */
const settingsStatus = { visible: false, configured: false, error: null }

/** volatile 字段在运行时表现为 { get(), set() }，这里统一解包成普通值 */
function readValue(value) {
  if (value && typeof value === 'object' && typeof value.get === 'function' && typeof value.set === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}

/** 设置优先，其次环境变量，最后内置默认 */
function resolveConfig(config) {
  const merged = { ...DEFAULT_CONFIG }
  for (const [key, value] of Object.entries(config ?? {})) {
    const plain = readValue(value)
    if (plain !== undefined && plain !== null && plain !== '') merged[key] = plain
  }
  if (!merged.imageApiBaseUrl) {
    merged.imageApiBaseUrl = process.env.GAL_IMAGE_API_BASE || process.env.OPENAI_BASE_URL || ''
  }
  if (!merged.imageApiKey) {
    merged.imageApiKey = process.env.GAL_IMAGE_API_KEY || process.env.OPENAI_API_KEY || ''
  }
  if (!merged.imageApiModel || merged.imageApiModel === DEFAULT_CONFIG.imageApiModel) {
    merged.imageApiModel = process.env.GAL_IMAGE_API_MODEL || merged.imageApiModel
  }
  if (!merged.comfyUrl) {
    merged.comfyUrl = process.env.COMFYUI_URL || DEFAULT_CONFIG.comfyUrl
  }
  return merged
}

const TREE_DOC = `剧情树对象：
{
  "start": "n1",
  "nodes": [
    { "id": "n1", "type": "narration", "text": "旁白/环境描写" },
    { "id": "n2", "type": "say", "speaker": "角色名", "text": "台词", "expression": "可选表情名", "position": "left|center-left|center|center-right|right" },
    { "id": "n3", "type": "choice", "title": "分支标题", "options": [
        { "text": "选项 A", "next": "n4" },
        { "text": "选项 B", "next": "n7" } ] },
    { "id": "n4", "type": "say", "speaker": "角色名", "text": "..." },
    { "id": "n7", "type": "end", "text": "可选收尾旁白" }
  ]
}
规则：
- id 可省略，省略时按数组顺序自动命名为 n1、n2…；start 省略则从第一个节点开始。
- 不带 next 的节点按数组顺序接到下一个节点；choice 的每个 option 必须写 next。
- 节点类型：narration（旁白）、say（角色台词，speaker 必须在 characters 里，否则自动补建）、story（整屏长文）、comment（作者注释，不参与运行）、choice（分支）、end（收尾并结束本章）、block（直通原始 block，用 {"type":"block","block":{"type":"camera","props":{...}}}）。
- speaker 用 characters[].name 里的名字，不要用角色的内部 id。`

function text(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

function clip(value, limit) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value)
  if (raw.length <= limit) return raw
  return `${raw.slice(0, limit)}\n…（已截断，共 ${raw.length} 字符）`
}

export function apply(ctx, rawConfig = {}) {
  const settings = resolveConfig(rawConfig)

  // 把本实例的 Config 注册进 DSH 的设置系统，client 端 settings.describe() 才看得到它。
  const settingsService = ctx.settings
  settingsStatus.visible = Boolean(settingsService)
  if (settingsService && typeof settingsService.configure === 'function') {
    try {
      const dispose = settingsService.configure({ auto: true })
      ctx.effect(() => dispose, 'gal-story-bridge: settings page policy')
      settingsStatus.configured = true
    } catch (error) {
      settingsStatus.error = error?.message ?? String(error)
      console.warn('[gal-story-bridge] settings.configure 失败：', settingsStatus.error)
    }
  } else {
    settingsStatus.error = 'settings 服务不可见'
  }

  ctx.tools.register({
    name: 'gal_chat_parse',
    description:
      '读取聊天记录并还原成「说话人 / 内容」轮次，供后续生成 galgame 剧情树。支持微信、QQ 导出文本、带时间戳的日志、JSON 数组，以及当前会话的对话。返回紧凑脚本与说话人统计。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '聊天记录文件路径（.txt / .json / .md）。与 text、source 三选一。' },
        text: { type: 'string', description: '直接给出的聊天记录原文。与 path、source 三选一。' },
        source: {
          type: 'string',
          enum: ['session'],
          description: 'source:"session" 表示取当前这段对话本身作为素材，此时忽略 path 与 text。',
        },
        format: {
          type: 'string',
          enum: ['auto', 'plain', 'wechat', 'qq', 'json'],
          description: '记录格式，默认 auto 自动识别。',
        },
        maxChars: { type: 'number', description: '返回脚本的字符上限，默认 12000。' },
        lastTurns: { type: 'number', description: 'source:"session" 时只取最后 N 条消息，适合长会话截取最近一段；不传表示全部。' },
        userLabel: { type: 'string', description: 'source:"session" 时用户消息的说话人名，默认「我」。' },
        assistantLabel: { type: 'string', description: 'source:"session" 时助手消息的说话人名，默认「你」。' },
        includeAssistant: { type: 'boolean', description: 'source:"session" 时是否收助手消息，默认 true；只想拿自己说的话时设 false。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      const maxChars = Number.isFinite(args.maxChars) && args.maxChars > 500 ? Math.floor(args.maxChars) : 12000
      let parsed = null

      if (args.source === 'session') {
        parsed = sessionTurns(exec.agent?.session, {
          lastTurns: args.lastTurns,
          userLabel: args.userLabel,
          assistantLabel: args.assistantLabel,
          includeAssistant: args.includeAssistant !== false,
        })
        if (!parsed) return '当前会话里没有可用的对话内容。换用 path 或 text 提供聊天记录。'
      } else if (typeof args.text === 'string' && args.text.trim()) {
        parsed = parseChatLog(args.text, { format: args.format ?? 'auto' })
      } else if (typeof args.path === 'string' && args.path.trim()) {
        const file = resolve(args.path.trim())
        let raw
        try {
          raw = await readFile(file, 'utf8')
        } catch (error) {
          return `读取失败：${file}\n${error.message}`
        }
        parsed = parseChatLog(raw, { format: args.format ?? 'auto' })
      } else {
        return '需要 path、text 或 source:"session" 其中一个。'
      }

      const script = toScriptText(parsed.turns, { maxChars })
      const payload = {
        format: parsed.format,
        stats: parsed.stats,
        speakers: parsed.speakers,
        truncated: script.truncated,
        script: script.text,
      }
      if (parsed.skipped) payload.skipped = parsed.skipped
      return clip(payload, maxChars + 4000)
    },
  })

  ctx.tools.register({
    name: 'gal_story_build',
    description:
      '把剧情树编译成 LetsGal Studio 工程并写入磁盘。mode:"new" 新建工程目录，mode:"addChapter" 往已有工程追加一章。只写剧情结构（章节片段与 block），不涉及图片音频素材。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。mode:"new" 时目录需不存在或为空。' },
        mode: {
          type: 'string',
          enum: ['new', 'addChapter'],
          description: 'new 新建工程（默认）；addChapter 往已有工程追加章节。',
        },
        projectName: { type: 'string', description: '工程名，mode:"new" 时使用。' },
        description: { type: 'string', description: '工程简介。' },
        chapterName: { type: 'string', description: '章节名，会成为 chapters/<章节名>.json。' },
        resolution: {
          type: 'object',
          properties: {
            width: { type: 'number' },
            height: { type: 'number' },
          },
          additionalProperties: false,
          description: '分辨率，默认 1920x1080。',
        },
        characters: {
          type: 'array',
          description: '角色表。name 会被台词里的 speaker 引用。',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              expressions: { type: 'array', items: { type: 'string' } },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        tree: {
          type: 'object',
          description: `${TREE_DOC}\n与 treeFile 二选一；两个都给时以 tree 为准。`,
          properties: {
            start: { type: 'string' },
            nodes: { type: 'array', items: { type: 'object' } },
          },
          required: ['nodes'],
        },
        treeFile: {
          type: 'string',
          description: '剧情树 JSON 文件路径。剧情很长时用它，避免把整棵树塞进参数。与 tree 二选一。',
        },
        preview: {
          type: 'boolean',
          description: '返回生成的剧本摘要（前 40 行），不打开 Studio 也能核对内容。默认 false。',
        },
        storyboard: {
          type: 'boolean',
          description: '返回分镜视图：一个 fragment 视为一个镜头，标注场景与出场角色。与 preview 二选一，同时给时 storyboard 优先。',
        },
        overwrite: { type: 'boolean', description: 'mode:"new" 且目录已有工程时是否覆盖。默认 false。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const mode = args.mode === 'addChapter' ? 'addChapter' : 'new'
      const characters = Array.isArray(args.characters) ? args.characters : []

      let tree = args.tree
      if (!tree && typeof args.treeFile === 'string' && args.treeFile.trim()) {
        const file = resolve(args.treeFile.trim())
        try {
          tree = JSON.parse(await readFile(file, 'utf8'))
        } catch (error) {
          return `读取剧情树文件失败：${file}\n${error.message}`
        }
      }
      if (!tree || !Array.isArray(tree.nodes)) {
        return '需要 tree 或 treeFile 其中一个，且必须含 nodes 数组。'
      }
      if (characters.length === 0 && Array.isArray(tree.characters)) {
        characters.push(...tree.characters)
      }

      // 追加章节时必须沿用工程里已有的角色 id，否则新章节的台词会指向不存在的角色
      let seed = []
      if (mode === 'addChapter') {
        try {
          seed = await readCharacters(args.projectDir)
        } catch (error) {
          return `读取已有角色失败：${error.message}`
        }
      }

      let compiled
      try {
        compiled = compileTree(tree, { characters: [...seed, ...characters] })
      } catch (error) {
        return `剧情树解析失败：${error.message}`
      }
      if (compiled.fragments.every((fragment) => fragment.blocks.length === 0)) {
        return '剧情树编译后没有任何 block，请检查 nodes 是否为空或 start 是否指向了不存在的节点。'
      }

      const extra = args.storyboard === true
        ? { storyboard: renderStoryboard(compiled.fragments) }
        : args.preview === true
          ? { preview: renderPreview(compiled.fragments) }
          : {}

      try {
        if (mode === 'addChapter') {
          const result = await addChapter({
            projectDir: args.projectDir,
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
          })
          return clip({
            mode,
            ...result,
            stats: compiled.stats,
            warnings: [...compiled.warnings, ...result.warnings],
            ...extra,
          }, 4000)
        }
        const result = await createProject({
          projectDir: args.projectDir,
          projectName: args.projectName || args.chapterName,
          description: args.description ?? '',
          resolution: args.resolution,
          chapterName: args.chapterName,
          fragments: compiled.fragments,
          characters: compiled.characters,
          overwrite: args.overwrite === true,
        })
        return clip({
          mode,
          ...result,
          stats: compiled.stats,
          warnings: [...compiled.warnings, ...result.warnings],
          ...extra,
          next: '在 LetsGal Studio 里用「打开工程」指向该目录即可看到剧情树。',
        }, 4000)
      } catch (error) {
        return `写入工程失败：${error.message}`
      }
    },
  })

  ctx.tools.register({
    name: 'gal_project_check',
    description:
      '检查 LetsGal 工程：章节文件是否齐全、main 片段是否存在、branch / if / callFragment 的 fragmentId 与 dialogue 的 characterId 是否都能解析。用于生成后验收或诊断打不开的工程。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。' },
        describe: { type: 'boolean', description: '同时返回章节与角色概览，默认 true。' },
      },
      required: ['projectDir'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const result = await validateProject(args.projectDir)
      const payload = { ...result }
      if (args.describe !== false) {
        try {
          payload.overview = await describeProject(args.projectDir)
        } catch (error) {
          payload.overview = { error: error.message }
        }
      }
      return clip(payload, 8000)
    },
  })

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
          enum: ['auto', 'comfyui', 'api'],
          description: 'auto 默认：ComfyUI 在线就用它，否则用已配置的 api。',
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
        comfy = await comfyProbe(comfyUrl)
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
        comfy = await comfyProbe(comfyUrl)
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
  ctx.tools.register({
    name: 'gal_draft_append',
    description:
      '把聊天内容追加进「章节草稿」。草稿是跨轮次、跨会话的持久素材层（<工程>/.gal-drafts/<章节>.json），'
      + '上下文被压缩后仍然保留。source:"session" 可直接把当前会话最近 N 条落进草稿——用户只管聊，助手负责记。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。目录不存在时会创建（草稿先于工程是允许的）。' },
        chapterName: { type: 'string', description: '章名，草稿按章名分槽。' },
        source: {
          type: 'string',
          enum: ['session'],
          description: 'source:"session" 表示从当前会话取素材；此时忽略 turns。',
        },
        lastTurns: { type: 'number', description: 'source:"session" 时取最近 N 条，默认 20。' },
        turns: {
          type: 'array',
          description: '直接给素材：[{kind:"say"|"narration", speaker?, text}]。与 source 二选一。',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['say', 'narration'] },
              speaker: { type: 'string' },
              text: { type: 'string' },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
        scene: { type: 'string', description: '这一章的地点/场景，用于就绪判据。' },
        characters: { type: 'array', items: { type: 'string' }, description: '具名角色，可多次追加。' },
        note: { type: 'string', description: '给作者自己的备注。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      let turns = Array.isArray(args.turns) ? args.turns : []
      let from = 'manual'

      if (args.source === 'session') {
        const lastTurns = Number.isFinite(args.lastTurns) && args.lastTurns > 0 ? Math.floor(args.lastTurns) : 20
        const parsed = sessionTurns(exec.agent?.session, { lastTurns })
        if (!parsed) return '当前会话里没有可用的对话内容。改用 turns 直接给素材。'
        turns = parsed.turns
        from = 'session'
      }

      if (turns.length === 0) return '没有可追加的内容：给 turns，或 source:"session"。'

      try {
        const result = await appendTurns(args.projectDir, args.chapterName, turns, {
          scene: args.scene,
          characters: Array.isArray(args.characters) ? args.characters : [],
          note: args.note,
          from,
        })
        const readiness = draftReadiness(result.draft)
        return clip({
          draftFile: draftPath(args.projectDir, args.chapterName),
          from,
          added: result.added,
          skipped: result.skipped,
          stats: result.stats,
          meta: result.draft.meta,
          readiness,
          warnings: result.warnings.length > 0 ? result.warnings : undefined,
          next: readiness.ready
            ? '素材够了，可以 gal_chapter_finalize 成章。'
            : `还差：${readiness.reasons.join('；')}`,
        }, 4000)
      } catch (error) {
        return `写草稿失败：${error.message}`
      }
    },
  })

  ctx.tools.register({
    name: 'gal_chapter_finalize',
    description:
      '把章节草稿编译成 LetsGal 工程里的一章：读草稿 → 编译 → 写盘 → 校验 → 返回剧本摘要。'
      + '不给 tree 时按草稿的线性顺序成章（没有分支）；要分支就在 tree 里显式写。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。' },
        chapterName: { type: 'string', description: '章名，与草稿槽名一致。' },
        tree: { type: 'object', description: '可选。给了就用它成章（可含 choice/ops/when），忽略草稿的线性顺序。' },
        treeFile: { type: 'string', description: '可选。剧情树 JSON 路径，与 tree 二选一。' },
        mode: { type: 'string', enum: ['new', 'addChapter'], description: 'new 新建工程（默认）；addChapter 往已有工程追加。' },
        overwrite: { type: 'boolean', description: 'mode:"new" 且目录已有工程时是否覆盖。' },
        consumeDraft: { type: 'boolean', description: '成章成功后删除草稿，默认 false（便于重跑）。' },
        preview: { type: 'boolean', description: '返回剧本摘要，默认 true。' },
        storyboard: { type: 'boolean', description: '返回分镜视图（镜头号 / 场景 / 出场角色），默认 false。与 preview 同时给时 storyboard 优先。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const loaded = await readDraft(args.projectDir, args.chapterName)
      const draft = loaded.draft

      let tree = args.tree
      if (!tree && typeof args.treeFile === 'string' && args.treeFile.trim()) {
        try {
          tree = JSON.parse(await readFile(resolve(args.treeFile.trim()), 'utf8'))
        } catch (error) {
          return `读取剧情树文件失败：${error.message}`
        }
      }
      const linearOnly = !tree || !Array.isArray(tree.nodes)
      if (linearOnly) {
        if (draft.turns.length === 0) {
          return `草稿是空的（${draftPath(args.projectDir, args.chapterName)}），先用 gal_draft_append 攒素材，或直接给 tree。`
        }
        tree = draftToTree(draft)
      }

      // compileTree 只认 [{ name }]：字符串会被当成没声明，导致角色重复补建
      const rawCharacters = Array.isArray(tree.characters) && tree.characters.length > 0
        ? tree.characters
        : (draft.meta.characters ?? [])
      const characters = rawCharacters
        .map((item) => (typeof item === 'string' ? { name: item.trim() } : item))
        .filter((item) => item && typeof item.name === 'string' && item.name.trim() !== '')

      const mode = args.mode === 'addChapter' ? 'addChapter' : 'new'
      let seed = []
      if (mode === 'addChapter') {
        try {
          seed = await readCharacters(args.projectDir)
        } catch (error) {
          return `读取已有角色失败：${error.message}`
        }
      }

      let compiled
      try {
        compiled = compileTree(tree, { characters: [...seed, ...characters] })
      } catch (error) {
        return `剧情树编译失败：${error.message}`
      }
      if (compiled.fragments.every((fragment) => fragment.blocks.length === 0)) {
        return '编译后没有任何 block，检查草稿内容或 tree。'
      }

      let result
      try {
        if (mode === 'addChapter') {
          result = await addChapter({
            projectDir: args.projectDir,
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
          })
        } else {
          result = await createProject({
            projectDir: args.projectDir,
            projectName: args.chapterName,
            description: draft.meta.note || '',
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
            overwrite: args.overwrite === true,
          })
        }
      } catch (error) {
        return `写入工程失败：${error.message}`
      }

      const report = await validateProject(args.projectDir)
      let consumed = false
      if (report.ok && args.consumeDraft === true) {
        consumed = await clearDraft(args.projectDir, args.chapterName)
      }

      return clip({
        mode,
        linearOnly,
        draftStatus: loaded.status,
        draftStats: draftStats(draft),
        projectDir: result.projectDir,
        chapterFile: result.chapterFile,
        chapterId: result.chapterId,
        stats: compiled.stats,
        fragments: compiled.fragments.map((f) => ({ name: f.name, blocks: f.blocks.length })),
        checklist: { ok: report.ok, issues: report.issues },
        draftConsumed: consumed,
        warnings: compiled.warnings.length > 0 ? compiled.warnings : undefined,
        storyboard: args.storyboard === true ? renderStoryboard(compiled.fragments) : undefined,
        preview: args.storyboard === true || args.preview === false ? undefined : renderPreview(compiled.fragments),
        next: '在 LetsGal Studio 里用「打开工程」指向该目录。',
      }, 6000)
    },
  })

  ctx.tools.register({
    name: 'gal_settings_probe',
    description:
      '诊断用：从 Host 侧读 settings 服务实际登记了哪些配置项（namespace），确认本插件的 Config 是否在其中。排查「设置 → Gal 创作」页显示「没有找到配置项」时用。',
    parameters: {
      type: 'object',
      properties: {
        includeSchema: { type: 'boolean', description: '同时返回本插件那条的 schema 摘要，默认 false。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const service = ctx.settings
      if (!service) {
        return JSON.stringify({ ok: false, reason: 'settings 服务不可见（inject 未生效）' }, null, 2)
      }
      let descriptors = []
      try {
        descriptors = service.describe({ redactSecrets: true }) ?? []
      } catch (error) {
        return JSON.stringify({ ok: false, reason: `describe 失败：${error.message}` }, null, 2)
      }
      const rows = (Array.isArray(descriptors) ? descriptors : []).map((entry) => ({
        ns: String(entry?.ns ?? '?'),
        autoGenerate: entry?.autoGenerate,
        applies: entry?.applies,
        hasUser: entry?.user !== undefined,
        keys: entry?.value && typeof entry.value === 'object' ? Object.keys(entry.value) : [],
      }))
      const mine = rows.filter((row) => /gal-story-bridge/u.test(row.ns))
      const payload = {
        ok: true,
        registration: { ...settingsStatus },
        config: {
          defined: Boolean(Config),
          fields: (() => {
            if (!Config || typeof Config.toJSON !== 'function') return []
            try {
              const raw = Config.toJSON()
              const root = raw?.refs?.[raw?.uid]
              return Object.keys(root?.dict ?? {})
            } catch {
              return []
            }
          })(),
        },
        total: rows.length,
        allNamespaces: rows.map((row) => row.ns),
        mine,
        verdict: mine.length > 0 ? 'Host 侧已登记，client 应该能找到' : 'Host 侧没有本插件的配置项',
        hint: mine.length > 0
          ? undefined
          : 'settings.describe() 只列「注册了设置页策略」的实例。检查 apply 里的 settings.configure({ auto: true }) 是否真的执行了。',
      }
      if (args.includeSchema === true && mine.length > 0) {
        const hit = (Array.isArray(descriptors) ? descriptors : []).find((entry) => /gal-story-bridge/u.test(String(entry?.ns)))
        payload.schema = hit?.schema
        payload.value = hit?.value
      }
      return clip(payload, 8000)
    },
  })

  ctx.tools.register({
    name: 'gal_preset_probe',
    description:
      '诊断用：读取 Host 的 agent preset roster 与每个 preset 的注册状态（含激活失败的 broken 原文），以及本插件在 Loader 里的可见信息。排查「新会话里看不到 Gal 创作模式」时用。',
    parameters: {
      type: 'object',
      properties: {
        includeComposition: {
          type: 'boolean',
          description: '同时返回每个 preset 的插件清单（readDocument），默认 false。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const service = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined
      if (!service) {
        return JSON.stringify({
          ok: false,
          reason: 'agentPresets 服务在当前上下文不可见',
          hint: '如果 preset 列表里连 standard / ptc 都没有，说明 registry 本身没挂载。',
        }, null, 2)
      }

      const payload = { ok: true, service: 'agentPresets' }
      try {
        const roster = await service.remoteExportList()
        payload.roster = roster
        payload.count = Array.isArray(roster?.presets) ? roster.presets.length : 0
        payload.ids = (roster?.presets ?? []).map((row) => row.id)
        payload.broken = (roster?.presets ?? [])
          .filter((row) => row.broken !== undefined)
          .map((row) => ({ id: row.id, broken: row.broken }))
      } catch (error) {
        payload.rosterError = `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`
        try {
          const plain = await service.list()
          payload.plainList = plain
          payload.ids = (plain ?? []).map((row) => row.id)
        } catch (inner) {
          payload.plainListError = `${inner?.name ?? 'Error'}: ${inner?.message ?? String(inner)}`
        }
      }

      if (args.includeComposition) {
        const documents = {}
        for (const id of payload.ids ?? []) {
          try {
            documents[id] = await service.readDocument(id)
          } catch (error) {
            documents[id] = `读取失败：${error?.message ?? String(error)}`
          }
        }
        payload.documents = documents
      }

      return clip(payload, 9000)
    },
  })
}

function withIndex(name, index) {
  const match = /^(.*?)(\.[a-zA-Z0-9]{2,5})$/u.exec(name)
  return match ? `${match[1]}-${index}${match[2]}` : `${name}-${index}`
}
