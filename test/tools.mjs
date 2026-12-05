/**
 * 工具层端到端冒烟：mock ctx + 临时工程，把 9 个工具的 execute 各跑一次。
 *
 * 为什么需要这一层：smoke/config 都只验证注册与 lib 层函数，工具函数体里少一个 import、
 * 拼错一个字段名，它们在 CI 里都看不见——拆 index.js 时这类错误只能靠这里炸出来。
 *
 *   node test/tools.mjs
 */
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(HERE, '..')

let failed = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed += 1
}

const sameSet = (a, b) => {
  const left = [...new Set(a)].sort()
  const right = [...new Set(b)].sort()
  return left.length === right.length && left.every((value, index) => value === right[index])
}
const missing = (a, b) => a.filter((value) => !b.includes(value))

const workspace = mkdtempSync(join(tmpdir(), 'gal-tools-'))
const proj = join(workspace, 'proj')
const draftProj = join(workspace, 'draft-proj')

console.log('[1] 装配（mock ctx）')
const tools = new Map()
const ctx = {
  tools: { register: (definition) => { tools.set(definition.name, definition); return () => {} } },
  settings: { configure: () => () => {}, describe: () => [] },
  effect: (callback) => callback(),
  get: () => undefined,
}
apply(ctx, { comfyUrl: 'http://127.0.0.1:1', timeoutMs: 800, imageHttpPollInterval: 20 })
check('注册 9 个工具', tools.size === 9, [...tools.keys()].join(', '))
check('每个工具都有 execute', [...tools.values()].every((tool) => typeof tool.execute === 'function'))
check('每个工具都有 output.render', [...tools.values()].every((tool) => typeof tool.output?.render === 'function'))

const run = async (name, args) => {
  const tool = tools.get(name)
  if (!tool) throw new Error(`没有注册 ${name}`)
  const value = await tool.execute(args, { agent: undefined })
  const [{ text: rendered }] = tool.output.render(args, value)
  return { value, rendered }
}

console.log('\n[2] Config / DEFAULT_CONFIG / client FIELDS 三处字段不许漂')
const indexSource = readFileSync(join(ROOT, 'index.js'), 'utf8')
const clientSource = readFileSync(join(ROOT, 'client.js'), 'utf8')
const configKeys = [...indexSource.matchAll(/^ {4}(\w+): z\./gmu)].map((match) => match[1])
const defaultBlock = /const DEFAULT_CONFIG = \{([\s\S]*?)\n\}/u.exec(indexSource)
const defaultKeys = defaultBlock ? [...defaultBlock[1].matchAll(/^ {2}(\w+):/gmu)].map((match) => match[1]) : []
const fieldBlock = /const FIELDS = \[([\s\S]*?)\n {4}\]/u.exec(clientSource)
const fieldKeys = fieldBlock ? [...fieldBlock[1].matchAll(/key: '(\w+)'/gu)].map((match) => match[1]) : []
check('Config 有 21 个字段', configKeys.length === 21, String(configKeys.length))
check('Config 与 DEFAULT_CONFIG 一致', sameSet(configKeys, defaultKeys), `缺 ${missing(configKeys, defaultKeys).join(',') || '无'}`)
check('Config 与 client FIELDS 一致', sameSet(configKeys, fieldKeys), `缺 ${missing(configKeys, fieldKeys).join(',') || '无'}；多 ${missing(fieldKeys, configKeys).join(',') || '无'}`)

console.log('\n[3] gal_chat_parse')
const parsed = await run('gal_chat_parse', { text: '阿岚：下雨了\n我：那就别出门' })
const parsedJson = JSON.parse(parsed.rendered)
check('认出说话人', parsedJson.speakers.length === 2, parsedJson.speakers.map((row) => row.name).join(' / '))
check('产出脚本', typeof parsedJson.script === 'string' && parsedJson.script.includes('阿岚'))

console.log('\n[4] gal_story_build（新建工程，含分支）')
const tree = {
  characters: [{ name: '阿岚', expressions: ['平静', '微笑'] }],
  nodes: [
    { type: 'narration', text: '雨落在铁皮棚上。' },
    { type: 'say', speaker: '阿岚', text: '你来了。', expression: '平静' },
    {
      type: 'choice',
      title: '要接话吗',
      options: [
        { text: '点头', next: 'y' },
        { text: '沉默', next: 'n' },
      ],
    },
    { id: 'y', type: 'say', speaker: '阿岚', text: '那就好。', expression: '微笑' },
    { id: 'n', type: 'narration', text: '两个人都没说话。' },
  ],
}
const built = await run('gal_story_build', {
  projectDir: proj,
  chapterName: '第一章 雨',
  mode: 'new',
  tree,
})
const builtJson = JSON.parse(built.rendered)
check('写出章节文件', typeof builtJson.chapterFile === 'string', builtJson.chapterFile)
check('工程里有 project.json', readFileSync(join(proj, 'project.json'), 'utf8').includes('第一章 雨'))

console.log('\n[5] gal_project_check')
const checked = await run('gal_project_check', { projectDir: proj })
const checkedJson = JSON.parse(checked.rendered)
check('ok 为 true', checkedJson.ok === true, JSON.stringify(checkedJson.issues ?? []))

console.log('\n[6] gal_image_backends（没有后端在跑）')
const backends = await run('gal_image_backends', { projectDir: proj })
const backendsJson = JSON.parse(backends.rendered)
check('报出 comfyui 探测结果', backendsJson.comfyui !== undefined, String(backendsJson.comfyui?.online))
check('列出 Studio 的资源目录白名单', Array.isArray(backendsJson.assetDirs) && backendsJson.assetDirs.length === 11, String(backendsJson.assetDirs?.length))
check('读过工程里已有的资源', backendsJson.existing !== undefined && Object.keys(backendsJson.existing).length === 0, JSON.stringify(backendsJson.existing))
check('没有后端时给三条路', /三条路/u.test(backendsJson.hint ?? ''), String(backendsJson.hint).slice(0, 24))

console.log('\n[7] gal_gen_image（后端缺失要给出可操作报错）')
const gen = await run('gal_gen_image', { projectDir: proj, prompt: '雨夜', backend: 'http' })
const genJson = JSON.parse(gen.rendered)
check('没有写出文件', (genJson.saved ?? []).length === 0)
check('错误里说明缺什么', /基址/u.test((genJson.errors ?? []).join('')), (genJson.errors ?? []).join(''))

console.log('\n[8] gal_draft_append')
const appended = await run('gal_draft_append', {
  projectDir: draftProj,
  chapterName: '第二章 风',
  scene: '码头',
  characters: ['阿岚'],
  turns: [
    { kind: 'narration', text: '风把雨吹斜了。' },
    { kind: 'say', speaker: '阿岚', text: '船要开了。' },
  ],
})
const appendedJson = JSON.parse(appended.rendered)
check('写入 2 轮', appendedJson.added === 2, String(appendedJson.added))
check('记住场景与角色', appendedJson.meta.scene === '码头' && appendedJson.meta.characters.includes('阿岚'), JSON.stringify(appendedJson.meta))
check('还不够一章', appendedJson.readiness.ready === false, appendedJson.readiness.reasons.join('；'))

console.log('\n[9] gal_chapter_finalize（草稿成章）')
const finalized = await run('gal_chapter_finalize', {
  projectDir: draftProj,
  chapterName: '第二章 风',
  mode: 'new',
})
const finalizedJson = JSON.parse(finalized.rendered)
check('线性成章', finalizedJson.linearOnly === true)
check('校验通过', finalizedJson.checklist.ok === true, JSON.stringify(finalizedJson.checklist.issues))
check('工程落地', readFileSync(join(draftProj, 'project.json'), 'utf8').includes('第二章 风'))
check('草稿默认保留', finalizedJson.draftConsumed === false)

console.log('\n[10] gal_settings_probe / gal_preset_probe（诊断工具不许抛）')
const settingsProbe = await run('gal_settings_probe', {})
const settingsJson = JSON.parse(settingsProbe.rendered)
check('回 ok 与 verdict', settingsJson.ok === true && typeof settingsJson.verdict === 'string', settingsJson.verdict)
const presetProbe = await run('gal_preset_probe', {})
const presetJson = JSON.parse(presetProbe.rendered)
check('没有 agentPresets 时给出原因', presetJson.ok === false && /agentPresets/u.test(presetJson.reason), presetJson.reason)

console.log('\n[11] 道具：多张图同名要带序号')
const { withIndex } = await import('../lib/toolkit.js')
check('插在扩展名前', withIndex('a/b.png', 2) === 'a/b-2.png', withIndex('a/b.png', 2))
check('没扩展名就接在后面', withIndex('plain', 2) === 'plain-2', withIndex('plain', 2))

console.log('\n[12] 关掉 AI 生图后，生图工具直接拒绝且不联网')
const offTools = new Map()
const offCtx = {
  tools: { register: (definition) => { offTools.set(definition.name, definition); return () => {} } },
  settings: { configure: () => () => {}, describe: () => [] },
  effect: (callback) => callback(),
  get: () => undefined,
}
apply(offCtx, { imageGenEnabled: false, comfyUrl: 'http://127.0.0.1:1', imageApiBaseUrl: '', timeoutMs: 800 })

const runOff = async (name, args) => {
  const tool = offTools.get(name)
  const value = await tool.execute(args, { agent: undefined })
  return JSON.parse(tool.output.render(args, value)[0].text)
}
const offGen = await runOff('gal_gen_image', { projectDir: proj, prompt: '雨夜' })
check('gal_gen_image 报未开启', offGen.enabled === false && /已关闭/u.test(offGen.error), offGen.error)
check('提示里指向开关名称', /开启 AI 生图/u.test(offGen.hint ?? ''), String(offGen.hint).slice(0, 30))
check('没有写出任何资源', !existsSync(join(proj, 'assets', 'backgrounds')) || readdirSync(join(proj, 'assets', 'backgrounds')).length === 0)

const offBackends = await runOff('gal_image_backends', { projectDir: proj })
check('gal_image_backends 报未开启', offBackends.enabled === false, String(offBackends.enabled))
check('关掉时不探测后端', offBackends.comfyui === undefined, JSON.stringify(offBackends.comfyui ?? null))
check('仍然回报配置形状', offBackends.settings?.comfyUrl === 'http://127.0.0.1:1', JSON.stringify(offBackends.settings ?? {}))

rmSync(workspace, { recursive: true, force: true })
console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
