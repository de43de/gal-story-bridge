/**
 * 验证 Config 在「link 到工作区」这条路径下能被正确加载。
 * 不设 DSH_PROFILE_DIR 时应当优雅降级（Config 为 undefined），插件仍可工作。
 *
 * 需要真跑时用环境变量给 profile 目录，例如：
 *   DSH_PROFILE_DIR=/path/to/.dsh/profiles/desktop node test/config.mjs
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_PROFILE_DIR = process.env.DSH_PROFILE_DIR
  || join(homedir(), '.dsh', 'profiles', 'desktop')

const mod = await import('../index.js')

// 没有 DSH profile（CI、或纯 node 环境）时找不到 schemastery，Config 为 undefined。
// 这是预期降级，不是失败——插件本身照常工作，只是设置面板没有表单。
if (mod.Config === undefined) {
  console.log('跳过：当前环境找不到 @deepseek-ai/schemastery（CI 或未安装 DSH profile 时正常）。')
  process.exit(0)
}

let failed = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed += 1
}

console.log('DSH_PROFILE_DIR =', process.env.DSH_PROFILE_DIR)
console.log('\n[1] Config 导出')
check('有 Config', mod.Config !== undefined && mod.Config !== null, String(typeof mod.Config))

console.log('\n[2] 配置结构（schemastery 的 refs 图）')
let raw = null
try {
  raw = mod.Config.toJSON()
} catch (error) {
  console.log('  toJSON 失败:', error.message)
}
check('Config 有 schemastery 形状（DSH 只认这个格式）', Boolean(raw) && typeof raw === 'object')
if (raw) {
  const root = raw.refs?.[raw.uid]
  const dict = root?.dict ?? {}
  const names = Object.keys(dict)
  console.log('  字段:', names.join(', '))
  check('根是 object', root?.type === 'object', String(root?.type))
  check('字段齐全（21 项）', names.length === 21, String(names.length))
  for (const key of ['imageGenEnabled', 'comfyUrl', 'comfyTemplate', 'comfyCheckpoint', 'imageApiBaseUrl', 'imageApiKey', 'imageApiModel', 'preferBackend', 'timeoutMs', 'imageHttpMethod', 'imageHttpPath', 'imageHttpHeaders', 'imageHttpBody', 'imageHttpMode', 'imageHttpResponseType', 'imageHttpPick', 'imageHttpResponsePick', 'imageHttpPollPath', 'imageHttpPollInterval', 'imageHttpImagePick', 'imageHttpImagePath']) {
    check(`含 ${key}`, names.includes(key))
  }
  const comfy = raw.refs?.[dict.comfyUrl]
  check('comfyUrl 默认值', comfy?.meta?.default === 'http://127.0.0.1:8188', JSON.stringify(comfy?.meta?.default))
  check('comfyUrl 带说明', typeof comfy?.meta?.description === 'string', String(comfy?.meta?.description))
  const prefer = raw.refs?.[dict.preferBackend]
  check('preferBackend 是 union', prefer?.type === 'union' && Array.isArray(prefer.list), JSON.stringify(prefer?.type))
  const timeout = raw.refs?.[dict.timeoutMs]
  check('timeoutMs 默认 300000', timeout?.meta?.default === 300000, JSON.stringify(timeout?.meta?.default))
  // DSH 的 settings.describe() 只保留 volatile 字段；一个都没有时整个 entry 会被跳过
  const volatileFlags = Object.values(dict).map((id) => raw.refs?.[id]?.meta?.volatile === true)
  check('每个字段都声明了 volatile', volatileFlags.length === 21 && volatileFlags.every(Boolean),
    volatileFlags.map((v) => (v ? 'v' : '-')).join(''))
}

console.log('\n[3] apply 可调用（mock ctx）')
const registered = []
const ctx = {
  tools: { register: (definition) => { registered.push(definition); return () => {} } },
}
try {
  mod.apply(ctx, { imageApiBaseUrl: 'https://example.com/v1', imageApiKey: 'k', preferBackend: 'api' })
  check('注册了工具', registered.length === 9, registered.map((t) => t.name).join(', '))
  check('工具名齐全', ['gal_chat_parse', 'gal_story_build', 'gal_project_check', 'gal_image_backends', 'gal_gen_image', 'gal_draft_append', 'gal_chapter_finalize', 'gal_settings_probe', 'gal_preset_probe']
    .every((n) => registered.some((t) => t.name === n)))
  check('每个工具都有 parameters', registered.every((t) => t.parameters && t.parameters.type === 'object'))
  check('每个工具都有 output.render', registered.every((t) => typeof t.output?.render === 'function'))
} catch (error) {
  check('apply 不抛错', false, error.message)
}

console.log('\n[4] 空配置也能起')
const registered2 = []
mod.apply({ tools: { register: (d) => { registered2.push(d); return () => {} } } }, {})
check('空配置注册 9 个工具', registered2.length === 9, String(registered2.length))

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
