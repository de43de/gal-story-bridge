/**
 * 验证 Config 在「link 到工作区」这条路径下能被正确加载。
 * 不设 DSH_PROFILE_DIR 时应当优雅降级（Config 为 undefined），插件仍可工作。
 */
process.env.DSH_PROFILE_DIR = process.env.DSH_PROFILE_DIR
  || 'C:/Users/huang\'xu\'guang/.dsh/profiles/desktop'

const mod = await import('../index.js')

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
check('能导出结构', Boolean(raw) && typeof raw === 'object')
if (raw) {
  const root = raw.refs?.[raw.uid]
  const dict = root?.dict ?? {}
  const names = Object.keys(dict)
  console.log('  字段:', names.join(', '))
  check('根是 object', root?.type === 'object', String(root?.type))
  check('含 comfyUrl', names.includes('comfyUrl'))
  check('含 comfyTemplate', names.includes('comfyTemplate'))
  check('含 imageApiBaseUrl', names.includes('imageApiBaseUrl'))
  check('含 imageApiKey', names.includes('imageApiKey'))
  check('含 imageApiModel', names.includes('imageApiModel'))
  check('含 preferBackend', names.includes('preferBackend'))
  const comfy = raw.refs?.[dict.comfyUrl]
  check('comfyUrl 默认值', comfy?.meta?.default === 'http://127.0.0.1:8188', JSON.stringify(comfy?.meta?.default))
  check('comfyUrl 带说明', typeof comfy?.meta?.description === 'string', String(comfy?.meta?.description))
  const prefer = raw.refs?.[dict.preferBackend]
  check('preferBackend 是 union', prefer?.type === 'union' && Array.isArray(prefer.list), JSON.stringify(prefer?.type))
  const apiBase = raw.refs?.[dict.imageApiBaseUrl]
  check('imageApiBaseUrl 带说明', typeof apiBase?.meta?.description === 'string', String(apiBase?.meta?.description))
  const timeout = raw.refs?.[dict.timeoutMs]
  check('timeoutMs 默认 300000', timeout?.meta?.default === 300000, JSON.stringify(timeout?.meta?.default))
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
