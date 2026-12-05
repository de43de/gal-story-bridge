/**
 * @local/gal-story-bridge
 *
 * 把聊天内容 / 聊天记录变成 galgame 剧情树，并直接写成 LetsGal Studio 能打开
 * 的工程目录（只处理剧情树，不处理图片与音频素材）。
 *
 * 本文件只留三件事：Config（schemastery）、配置解析、apply 里的装配。
 * 9 个工具各自住在 tools/<name>.js，注册与实现都在那边：
 *   gal_chat_parse · gal_story_build · gal_project_check · gal_image_backends
 *   gal_gen_image · gal_draft_append · gal_chapter_finalize
 *   gal_settings_probe · gal_preset_probe
 */
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { registerChatParse } from './tools/chat-parse.js'
import { registerStoryBuild } from './tools/story-build.js'
import { registerProjectCheck } from './tools/project-check.js'
import { registerImageBackends } from './tools/image-backends.js'
import { registerGenImage } from './tools/gen-image.js'
import { registerDraftAppend } from './tools/draft-append.js'
import { registerChapterFinalize } from './tools/chapter-finalize.js'
import { registerSettingsProbe } from './tools/settings-probe.js'
import { registerPresetProbe } from './tools/preset-probe.js'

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
    // —— 总开关：关掉后生图工具直接拒绝，不探测也不联网 ——
    imageGenEnabled: z.boolean().default(true).description('是否开启 AI 生图；关掉后剧情结构照常产出').volatile(),
    imageApiBaseUrl: z.string().default('').description('生图端点基址——本地或远端都填这里（ComfyUI 例外，它有单独的 comfyUrl）').volatile(),
    imageApiKey: z.string().default('').description('生图 API 密钥').volatile(),
    imageApiModel: z.string().default('gpt-image-1').description('生图 API 模型名').volatile(),
    preferBackend: z.union(['auto', 'comfyui', 'http', 'api']).default('auto').description('默认生图后端').volatile(),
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
  imageGenEnabled: true,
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

  registerChatParse(ctx)
  registerStoryBuild(ctx)
  registerProjectCheck(ctx)
  registerImageBackends(ctx, { settings, settingsStatus, Config })
  registerGenImage(ctx, { settings, settingsStatus, Config })
  registerDraftAppend(ctx)
  registerChapterFinalize(ctx)
  registerSettingsProbe(ctx, { settings, settingsStatus, Config })
  registerPresetProbe(ctx)
}

