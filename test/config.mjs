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

console.log('\n[2] 配置结构（zod shape）')
const shape = mod.Config && mod.Config.shape ? mod.Config.shape : null
check('Config 是 zod object', Boolean(shape), String(typeof mod.Config))
if (shape) {
  const names = Object.keys(shape)
  console.log('  字段:', names.join(', '))
  check('八个字段齐全', names.length === 8, String(names.length))
  for (const key of ['comfyUrl', 'comfyTemplate', 'comfyCheckpoint', 'imageApiBaseUrl', 'imageApiKey', 'imageApiModel', 'preferBackend', 'timeoutMs']) {
    check(`含 ${key}`, names.includes(key))
  }
  const defaults = mod.Config.parse({})
  check('comfyUrl 默认值', defaults.comfyUrl === 'http://127.0.0.1:8188', String(defaults.comfyUrl))
  check('comfyTemplate 默认 sdxl', defaults.comfyTemplate === 'sdxl', String(defaults.comfyTemplate))
  check('preferBackend 默认 auto', defaults.preferBackend === 'auto', String(defaults.preferBackend))
  check('timeoutMs 默认 300000', defaults.timeoutMs === 300000, String(defaults.timeoutMs))
  check('枚举拒绝非法值', mod.Config.safeParse({ comfyTemplate: 'nope' }).success === false, '')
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
