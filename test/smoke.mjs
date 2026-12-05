import { parseChatLog, toScriptText } from '../lib/chatlog.js'
import { compileTree } from '../lib/tree.js'
import { createProject, validateProject, describeProject } from '../lib/project.js'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { rm, readFile } from 'node:fs/promises'

let failed = 0
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${label}`)
  } else {
    failed += 1
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[1] 聊天记录解析：昵称：内容')
const a = parseChatLog('林昭：今天的风很轻。\n我说：嗯。\n（沉默了一会儿）')
check('识别 2 个说话人', a.speakers.length === 2, JSON.stringify(a.speakers))
check('第一句是 say', a.turns[0].kind === 'say' && a.turns[0].speaker === '林昭', JSON.stringify(a.turns[0]))
check('括号行变旁白', a.turns[2].kind === 'narration', JSON.stringify(a.turns[2]))

console.log('\n[2] 聊天记录解析：微信头行')
const wx = `林昭  2024-05-01 21:03:11
你在吗
我  2024-05-01 21:03:40
在
林昭  2024-05-01 21:04:02
那就好
第二行内容`
const b = parseChatLog(wx, { format: 'wechat' })
check('微信头行解析出 2 人', b.speakers.length === 2, JSON.stringify(b.speakers))
check('多行正文合并', b.turns.some((t) => t.text.includes('那就好\n第二行内容')), JSON.stringify(b.turns))

console.log('\n[3] 聊天记录解析：JSON')
const c = parseChatLog(JSON.stringify([
  { role: 'user', text: '我做了个梦' },
  { role: 'assistant', content: '梦见什么了？' },
  { speaker: '林昭', text: '梦里有海。' },
]))
check('JSON 数组解析', c.turns.length === 3, JSON.stringify(c.turns))
check('JSON speakers 统计', c.speakers.length >= 2, JSON.stringify(c.speakers))

console.log('\n[4] 脚本压缩')
const script = toScriptText(c.turns, { maxChars: 100 })
check('脚本含说话人前缀', script.text.includes('林昭：梦里有海。'), script.text)

console.log('\n[5] 剧情树编译：线性 + 分支')
const tree = {
  start: 'n1',
  nodes: [
    { id: 'n1', type: 'narration', text: '雨夜。' },
    { id: 'n2', type: 'say', speaker: '林昭', text: '你来了。' },
    { id: 'n3', type: 'choice', title: '怎么回应', options: [
      { text: '留下', next: 'n4' },
      { text: '离开', next: 'n5' },
    ] },
    { id: 'n4', type: 'say', speaker: '我', text: '我不走了。', next: 'n6' },
    { id: 'n5', type: 'narration', text: '我转身走进雨里。' },
    { id: 'n6', type: 'end', text: '雨停了。' },
  ],
}
const compiled = compileTree(tree, { characters: [{ name: '林昭' }] })
check('产出 main + 分支片段', compiled.fragments.length >= 3, JSON.stringify(compiled.fragments.map((f) => f.name)))
check('main 里有 branch', compiled.fragments[0].blocks.some((bl) => bl.type === 'branch'))
check('自动补建角色「我」', compiled.characters.length === 2, JSON.stringify(compiled.characters.map((x) => x.name)))
check('传入的角色补上了 id', compiled.characters.every((c) => typeof c.id === 'string' && c.id.length > 10),
  JSON.stringify(compiled.characters.map((c) => c.id)))
const dialogueBlocks = compiled.fragments.flatMap((f) => f.blocks).filter((bl) => bl.type === 'dialogue')
check('dialogue 都带 characterId', dialogueBlocks.length > 0 && dialogueBlocks.every((bl) => !!bl.props.characterId),
  JSON.stringify(dialogueBlocks.map((bl) => bl.props.characterId)))
check('分支片段以 endChapter 收尾', compiled.fragments.slice(1).every((f) => f.blocks.at(-1)?.type === 'endChapter'),
  JSON.stringify(compiled.fragments.slice(1).map((f) => f.blocks.at(-1)?.type)))

const branchBlock = compiled.fragments[0].blocks.find((bl) => bl.type === 'branch')
const choices = JSON.parse(branchBlock.props.choices)
check('branch 选项数正确', choices.length === 2, JSON.stringify(choices))
check('branch 选项指向真实片段 id', choices.every((ch) => compiled.fragments.some((f) => f.id === ch.fragmentId)))

console.log('\n[5b] 未声明的表情会被省略')
const withExpression = compileTree(
  { nodes: [{ type: 'say', speaker: '林昭', text: '嗯。', expression: '微笑' }] },
  { characters: [{ name: '林昭' }] },
)
const exprBlock = withExpression.fragments[0].blocks.find((b) => b.type === 'dialogue')
check('没配过的表情不写入', exprBlock?.props.expression === undefined, JSON.stringify(exprBlock?.props))
check('给出表情省略的警告', withExpression.warnings.some((w) => w.includes('不在角色')), JSON.stringify(withExpression.warnings))

const declaredExpression = compileTree(
  { nodes: [{ type: 'say', speaker: '林昭', text: '嗯。', expression: '微笑' }] },
  { characters: [{ name: '林昭', expressions: ['微笑'] }] },
)
const declaredBlock = declaredExpression.fragments[0].blocks.find((b) => b.type === 'dialogue')
check('声明过的表情保留', declaredBlock?.props.expression === '微笑', JSON.stringify(declaredBlock?.props))
check('角色 expressions 落盘保留', declaredExpression.characters[0].expressions[0] === '微笑', JSON.stringify(declaredExpression.characters[0]))

console.log('\n[6] 剧情树编译：合流会重复展开')
const dag = {
  nodes: [
    { id: 'a', type: 'choice', options: [{ text: '左', next: 'b' }, { text: '右', next: 'b' }] },
    { id: 'b', type: 'say', speaker: '林昭', text: '汇合点。', next: 'c' },
    { id: 'c', type: 'end' },
  ],
}
const dagCompiled = compileTree(dag, { characters: [{ name: '林昭' }] })
const sayCount = dagCompiled.fragments.flatMap((f) => f.blocks).filter((bl) => bl.type === 'dialogue').length
check('合流点共享片段（台词只留 1 份，不再按路径复制）', sayCount === 1, `实际 ${sayCount}`)

console.log('\n[7] 剧情树编译：环检测')
const loop = { nodes: [
  { id: 'x', type: 'narration', text: '1', next: 'y' },
  { id: 'y', type: 'narration', text: '2', next: 'x' },
] }
const loopCompiled = compileTree(loop)
check('环被截断并给出警告', loopCompiled.warnings.some((w) => w.includes('回环')), JSON.stringify(loopCompiled.warnings))

console.log('\n[8] 写工程 + 校验')
const dir = join(tmpdir(), `gal-bridge-smoke-${Date.now()}`)
const created = await createProject({
  projectDir: dir,
  projectName: '冒烟测试',
  chapterName: '开始',
  fragments: compiled.fragments,
  characters: compiled.characters,
})
check('project.json 写入', created.created.includes('project.json'), JSON.stringify(created.created))
const project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
check('chapterOrder 正确', project.chapterOrder[0] === '开始', JSON.stringify(project.chapterOrder))
check('chapterTreeOrder 指向章节 id', project.chapterTreeOrder[0].id === created.chapterId)

const chapter = JSON.parse(await readFile(join(dir, 'chapters', '开始.json'), 'utf8'))
check('章节片段命名', chapter.fragments[0].name === 'main', JSON.stringify(chapter.fragments.map((f) => f.name)))
check('章节有 blocks', chapter.fragments[0].blocks.length > 0)

const report = await validateProject(dir)
check('校验通过', report.ok === true, JSON.stringify(report.issues))

const overview = await describeProject(dir)
check('概览读到角色', overview.characters.length === 2, JSON.stringify(overview.characters))

console.log('\n[9] 追加章节')
const added = await addChapterSafe(dir, compiled.fragments, compiled.characters)
check('追加章节成功', added.chapterCount === 2, JSON.stringify(added))
const project2 = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
check('chapterOrder 变 2 章', project2.chapterOrder.length === 2, JSON.stringify(project2.chapterOrder))
const report2 = await validateProject(dir)
check('追加后仍校验通过', report2.ok === true, JSON.stringify(report2.issues))

console.log('\n[9b] 追加章节沿用工程已有的角色 id')
const { readCharacters, addChapter } = await import('../lib/project.js')
const seedChars = await readCharacters(dir)
check('readCharacters 读到带 id 的角色', seedChars.length === 2 && seedChars.every((c) => !!c.id), JSON.stringify(seedChars))
const ch2 = compileTree(
  { nodes: [{ type: 'say', speaker: '林昭', text: '第二天，站台空着。' }] },
  { characters: seedChars },
)
check('seed 后沿用原 id', ch2.characters[0].id === seedChars.find((c) => c.name === '林昭').id,
  `${ch2.characters[0].id} vs ${seedChars.find((c) => c.name === '林昭').id}`)
const addedWithSeed = await addChapter({
  projectDir: dir,
  chapterName: '第二章_空站台',
  fragments: ch2.fragments,
  characters: ch2.characters,
})
check('追加后没有补建重复角色的警告', addedWithSeed.warnings.length === 0, JSON.stringify(addedWithSeed.warnings))
const report3 = await validateProject(dir)
check('追加后引用闭合', report3.ok === true, JSON.stringify(report3.issues))

console.log('\n[10] 重名章节自动改名')
const dup = await addChapterSafe(dir, compiled.fragments, compiled.characters)
check('重名给出警告', dup.warnings.some((w) => w.includes('已存在')), JSON.stringify(dup.warnings))

console.log('\n[11] 会话读取（真实消息形状）')
const { sessionTurns } = await import('../lib/session.js')
const events = {
  // user/message 的 data 就是 UserMessage 本身，正常 source 是 { kind: 'user' }
  1: { seq: 1, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我做了个梦' }] } },
  // assistant/message 的 data 是 { message: {...} } 包装
  2: { seq: 2, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '梦见什么了？' }] } } },
  // 插件注入的 user/message：source.kind 自定义
  3: { seq: 3, type: 'user/message', data: { role: 'user', source: { kind: 'feed-the-seek-profile' }, content: [{ type: 'text', text: '注入的记忆' }] } },
  4: { seq: 4, type: 'assistant/message', data: { turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: '继续说。' }, { type: 'tool-call', id: 'c1', name: 'x', arguments: '{}' }] } } },
  5: { seq: 5, type: 'tool/result', data: {} },
  6: { seq: 6, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '梦里有海' }] } },
}
const mockSession = {
  surface: { nodes: [1, 2, 3, 4, 5, 6] },
  eventAt: (seq) => events[seq],
}
const fromSession = sessionTurns(mockSession)
check('用户消息被收下（kind:"user" 不算注入）', fromSession?.turns.filter((t) => t.speaker === '我').length === 2,
  JSON.stringify(fromSession?.turns))
check('读到 4 轮对话', fromSession?.turns.length === 4, JSON.stringify(fromSession?.turns.map((t) => t.text)))
check('跳过注入消息', !fromSession?.turns.some((t) => t.text.includes('注入的记忆')), JSON.stringify(fromSession?.turns))
check('注入计数为 1', fromSession?.skipped?.injected === 1, JSON.stringify(fromSession?.skipped))
check('assistant 从 data.message.content 取正文', fromSession?.turns[1].text === '梦见什么了？', JSON.stringify(fromSession?.turns[1]))
check('只取 text block', fromSession?.turns[2].text === '继续说。', JSON.stringify(fromSession?.turns[2]))
check('说话人标注为 我 / 你', fromSession?.speakers.map((s) => s.name).sort().join(',') === '你,我', JSON.stringify(fromSession?.speakers))
const lastTwo = sessionTurns(mockSession, { lastTurns: 2 })
check('lastTurns 只留最后 2 条', lastTwo?.turns.length === 2, JSON.stringify(lastTwo?.turns))
check('lastTurns 保留的是尾部', lastTwo?.turns.at(-1).text === '梦里有海', JSON.stringify(lastTwo?.turns.at(-1)))
const onlyUser = sessionTurns(mockSession, { includeAssistant: false })
check('includeAssistant:false 只留用户', onlyUser?.turns.every((t) => t.speaker === '我'), JSON.stringify(onlyUser?.turns))
check('没有 session 时返回 null', sessionTurns(null) === null)
check('没有 surface 时返回 null', sessionTurns({ eventAt: () => null }) === null)

console.log('\n[12] 校验：孤立片段与空片段')
const { writeFile: writeTestFile, mkdir: mkdirTest } = await import('node:fs/promises')
const orphanDir = join(tmpdir(), `gal-bridge-orphan-${Date.now()}`)
await mkdirTest(join(orphanDir, 'chapters'), { recursive: true })
await writeTestFile(join(orphanDir, 'project.json'), JSON.stringify({
  id: 'p1', name: '孤立片段', chapterOrder: ['c1'], chapterTreeOrder: [],
}), 'utf8')
await writeTestFile(join(orphanDir, 'characters.json'), JSON.stringify({ version: 2, characters: [] }), 'utf8')
await writeTestFile(join(orphanDir, 'chapters', 'c1.json'), JSON.stringify({
  id: 'c1',
  name: 'c1',
  fragments: [
    { id: 'f-main', name: 'main', blocks: [{ type: 'narration', props: {}, content: [{ type: 'text', text: '开场' }] }] },
    { id: 'f-orphan', name: '没人指向我', blocks: [{ type: 'narration', props: {}, content: [{ type: 'text', text: '孤儿' }] }] },
    { id: 'f-empty', name: '空片段', blocks: [] },
  ],
}), 'utf8')
const orphanReport = await validateProject(orphanDir)
check('孤立片段被报出来', orphanReport.issues.some((i) => i.message.includes('没有任何 branch')), JSON.stringify(orphanReport.issues))
check('空片段被报出来', orphanReport.issues.some((i) => i.message.includes('空片段')), JSON.stringify(orphanReport.issues))
check('只有 warn 时仍然 ok', orphanReport.ok === true, JSON.stringify(orphanReport.issues.map((i) => i.level)))
await rm(orphanDir, { recursive: true, force: true })

console.log('\n[13] 资源清单（assets/.manifest.json）')
const { saveAsset, readManifest, normalizeAssetPath, ASSET_DIRS } = await import('../lib/manifest.js')
const { createHash } = await import('node:crypto')
const assetDir = join(tmpdir(), `gal-bridge-assets-${Date.now()}`)
await mkdirTest(assetDir, { recursive: true })
await writeTestFile(join(assetDir, 'project.json'), JSON.stringify({ id: 'p', name: 'a', chapterOrder: [] }), 'utf8')

const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02])
const expectedHash = createHash('md5').update(pngBytes).digest('hex')
const saved1 = await saveAsset(assetDir, { kind: 'character', name: '林昭', buffer: pngBytes })
check('落盘到白名单目录 characters/', saved1.relativePath === 'characters/林昭.png', saved1.relativePath)
check('键是文件内容 MD5', saved1.hash === expectedHash, `${saved1.hash} vs ${expectedHash}`)
const manifest1 = await readManifest(assetDir)
check('清单登记了这一条', Object.keys(manifest1.entries).length === 1, JSON.stringify(Object.keys(manifest1.entries)))
check('清单字段形状', manifest1.entries[saved1.hash].path === 'characters/林昭.png'
  && typeof manifest1.entries[saved1.hash].size === 'number'
  && typeof manifest1.entries[saved1.hash].updatedAt === 'number', JSON.stringify(manifest1.entries[saved1.hash]))
check('background 与 cg 都进 backgrounds', (await saveAsset(assetDir, { kind: 'cg', name: 'cg1', buffer: Buffer.from([1, 2, 3]) })).relativePath.startsWith('backgrounds/'))

const png2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff])
await saveAsset(assetDir, { kind: 'character', name: '林昭', buffer: png2 })
const manifest2 = await readManifest(assetDir)
const samePath = Object.values(manifest2.entries).filter((e) => e.path === 'characters/林昭.png')
check('同路径换内容只剩一条', samePath.length === 1, JSON.stringify(samePath))
check('旧 hash 已移除', !manifest2.entries[expectedHash], JSON.stringify(Object.keys(manifest2.entries)))

let rejected = false
try {
  await saveAsset(assetDir, { kind: 'character', dir: 'not-a-dir', name: 'x', buffer: pngBytes })
} catch {
  rejected = true
}
check('白名单外的目录被拒', rejected)
check('normalizeAssetPath 拒绝非法路径',
  normalizeAssetPath('characters/x.png') === 'characters/x.png'
  && normalizeAssetPath('../evil.png') === null
  && normalizeAssetPath('C:/x.png') === null
  && normalizeAssetPath('characters') === null
  && normalizeAssetPath('fake/x.png') === null)
check('白名单是 Studio 的那 11 个', ASSET_DIRS.length === 11 && ASSET_DIRS.includes('backgrounds') && ASSET_DIRS.includes('characters'))
await rm(assetDir, { recursive: true, force: true })

console.log('\n[14] 变量分支与条件选项')
const varsTree = {
  nodes: [
    { id: 'c1', type: 'choice', title: '态度', options: [
      { text: '认真听', ops: [{ key: '林昭好感', op: '+=', value: 2 }] },
      { text: '敷衍', ops: [{ key: '林昭好感', op: '-=', value: 1 }] },
      { text: '留下', next: 'n1', when: '林昭好感 >= 3' },
      { text: '随便', next: 'n1', default: true },
    ] },
    { id: 'n1', type: 'say', speaker: '林昭', text: '嗯。' },
  ],
}
const varsCompiled = compileTree(varsTree, { characters: [{ name: '林昭' }] })
const varsBranch = varsCompiled.fragments[0].blocks.find((b) => b.type === 'branch')
const varsChoices = JSON.parse(varsBranch.props.choices)
check('四个选项都在', varsChoices.length === 4, String(varsChoices.length))
const plus = varsChoices[0]
check('无 next 且有 ops → vars 模式', plus.mode === 'vars', plus.mode)
check('vars 选项带 varOps', Array.isArray(plus.varOps) && plus.varOps.length === 1, JSON.stringify(plus.varOps))
check('加法翻译正确', plus.varOps[0].op === '+=' && plus.varOps[0].aKind === 'lit'
  && plus.varOps[0].aLit === '2' && plus.varOps[0].bKind === 'none', JSON.stringify(plus.varOps[0]))
check('减法翻译正确', varsChoices[1].varOps[0].op === '-=' && varsChoices[1].varOps[0].aLit === '1', JSON.stringify(varsChoices[1].varOps[0]))
check('vars 选项没有 fragmentId', !('fragmentId' in plus) || plus.fragmentId === undefined, JSON.stringify(plus))
check('when 透传成 visibleIf', varsChoices[2].visibleIf === '林昭好感 >= 3', JSON.stringify(varsChoices[2].visibleIf))
check('default 透传成 isDefault', varsChoices[3].isDefault === true, JSON.stringify(varsChoices[3].isDefault))
check('jump 选项仍带 fragmentId', typeof varsChoices[2].fragmentId === 'string' && varsChoices[2].fragmentId.length > 10)

const binaryTree = {
  nodes: [
    { id: 'c2', type: 'choice', options: [
      { text: '吃药', ops: [{ key: 'hp', op: '=', var: 'hp', b: 5, binOp: '-' }] },
    ] },
  ],
}
const binaryCompiled = compileTree(binaryTree)
const binaryOp = JSON.parse(binaryCompiled.fragments[0].blocks.find((b) => b.type === 'branch').props.choices)[0].varOps[0]
check('二元运算：a 用变量', binaryOp.aKind === 'var' && binaryOp.aVar === 'hp', JSON.stringify(binaryOp))
check('二元运算：b 用字面量', binaryOp.bKind === 'lit' && binaryOp.bLit === '5', JSON.stringify(binaryOp))
check('二元运算：binOp 保留', binaryOp.binOp === '-', JSON.stringify(binaryOp.binOp))

const badOps = compileTree({
  nodes: [{ id: 'c3', type: 'choice', options: [
    { text: 'X', ops: [{ key: 'k', op: '%%', value: 1 }] },
    { text: 'Y', ops: [{ value: 1 }] },
  ] }],
})
const badChoices = JSON.parse(badOps.fragments[0].blocks.find((b) => b.type === 'branch').props.choices)
check('非法 op 回退成 =', badChoices[0].varOps[0].op === '=', JSON.stringify(badChoices[0].varOps[0]))
check('非法 op 有警告', badOps.warnings.some((w) => w.includes('不认识的 op')), JSON.stringify(badOps.warnings))
check('无效 ops 被忽略并告知', badOps.warnings.some((w) => w.includes('ops 全部无效')), JSON.stringify(badOps.warnings))
check('无有效 ops 时退化为 jump', badChoices[1].mode === 'jump' && badChoices[1].fragmentId === '', JSON.stringify(badChoices[1]))

const mixed = compileTree({
  nodes: [
    { id: 'c4', type: 'choice', options: [
      { text: '两样都要', next: 'x1', ops: [{ key: 'k', op: '+=', value: 1 }] },
    ] },
    { id: 'x1', type: 'narration', text: '继续。' },
  ],
})
check('ops + next 同时给会警告并忽略 ops',
  mixed.warnings.some((w) => w.includes('不能带变量操作')), JSON.stringify(mixed.warnings))
const mixedChoice = JSON.parse(mixed.fragments[0].blocks.find((b) => b.type === 'branch').props.choices)[0]
check('混合情况仍按 jump 处理', mixedChoice.mode === 'jump' && !mixedChoice.varOps, JSON.stringify(mixedChoice))

console.log('\n[15] 章节草稿')
const { appendTurns, readDraft, draftToTree, draftReadiness, clearDraft, draftPath } = await import('../lib/draft.js')
const draftRoot = join(tmpdir(), `gal-draft-${Date.now()}`)
const chName = '第一章'

const d1 = await appendTurns(draftRoot, chName, [
  { kind: 'say', speaker: '林昭', text: '末班车还有十分钟。' },
  { kind: 'narration', text: '雨声盖住了脚步声。' },
], { scene: '雨夜站台', characters: ['林昭'], from: 'test' })
check('追加 2 条', d1.added === 2, String(d1.added))
check('统计正确', d1.stats.turns === 2 && d1.stats.chars > 0, JSON.stringify(d1.stats))

const d2 = await appendTurns(draftRoot, chName, [{ kind: 'say', speaker: '我', text: '我知道。' }], { characters: ['我'] })
check('第二次追加是累积而非覆盖', d2.stats.turns === 3, String(d2.stats.turns))
check('角色去重合并', d2.draft.meta.characters.join(',') === '林昭,我', d2.draft.meta.characters.join(','))
check('场景跨次保留', d2.draft.meta.scene === '雨夜站台', d2.draft.meta.scene)
check('sources 记录了来源', d2.draft.sources.length === 2, String(d2.draft.sources.length))

const back = await readDraft(draftRoot, chName)
check('回读一致', back.status === 'ok' && back.draft.turns.length === 3, `${back.status}/${back.draft.turns.length}`)

const missing = await readDraft(draftRoot, '不存在的章')
check('缺失返回空草稿而非报错', missing.status === 'missing' && missing.draft.turns.length === 0, missing.status)

const draftFile = draftPath(draftRoot, chName)
await writeTestFile(draftFile, '{ 这不是合法 json', 'utf8')
const broken = await readDraft(draftRoot, chName)
check('损坏时返回空草稿', broken.status === 'corrupt' && broken.draft.turns.length === 0, broken.status)
const rawAfter = await readFile(draftFile, 'utf8')
check('损坏时绝不覆盖原文件', rawAfter.includes('这不是'), rawAfter.slice(0, 16))

await writeTestFile(draftFile, `\uFEFF${JSON.stringify({ version: 1, chapterName: chName, turns: [{ kind: 'say', speaker: 'A', text: '带BOM' }] })}`, 'utf8')
const bomDraft = await readDraft(draftRoot, chName)
check('带 BOM 的草稿也能读', bomDraft.status === 'ok' && bomDraft.draft.turns.length === 1, bomDraft.status)

await writeTestFile(draftFile, JSON.stringify({ version: 99, turns: [] }), 'utf8')
const wrongVersion = await readDraft(draftRoot, chName)
check('版本不符被拒绝', wrongVersion.status === 'version', wrongVersion.status)

const blanks = await appendTurns(draftRoot, '空白测试', [{ text: '   ' }, { text: '有效' }])
check('空白 turn 被过滤', blanks.added === 1, String(blanks.added))

await clearDraft(draftRoot, chName)
const stacked = await appendTurns(draftRoot, chName, [
  { kind: 'narration', text: '末班车还有十分钟。' },
  { kind: 'say', speaker: '林昭', text: '你来了。' },
  { kind: 'say', speaker: '我', text: '我来了。' },
  { kind: 'narration', text: '车门合上。' },
], { scene: '站台', characters: ['林昭', '我'] })
const fromDraft = draftToTree(stacked.draft)
check('草稿转树：节点数一致', fromDraft.nodes.length === 4, String(fromDraft.nodes.length))
check('草稿转树：characters 是对象数组（不是裸字符串）',
  fromDraft.characters.length === 2 && fromDraft.characters.every((c) => c && typeof c.name === 'string'),
  JSON.stringify(fromDraft.characters))
const draftCompiled = compileTree(fromDraft, { characters: fromDraft.characters })
check('按草稿自己的角色表编译，不触发补建警告',
  !draftCompiled.warnings.some((w) => w.includes('不在 characters 里')),
  JSON.stringify(draftCompiled.warnings))
const draftProj = join(tmpdir(), `gal-draft-proj-${Date.now()}`)
await createProject({
  projectDir: draftProj,
  projectName: '草稿成章',
  chapterName: chName,
  fragments: draftCompiled.fragments,
  characters: draftCompiled.characters,
})
const draftReport = await validateProject(draftProj)
check('草稿成章后工程校验通过', draftReport.ok === true, JSON.stringify(draftReport.issues))
await rm(draftProj, { recursive: true, force: true })

const thin = draftReadiness({ turns: [{ kind: 'say', speaker: 'A', text: 'x' }], meta: { scene: '', characters: [] } })
check('素材不足时 not ready', thin.ready === false && thin.reasons.length >= 2, JSON.stringify(thin.reasons))
check('四轮也还不够（门槛 8 轮）', draftReadiness(stacked.draft).ready === false,
  JSON.stringify(draftReadiness(stacked.draft).reasons))

const richTurns = Array.from({ length: 10 }, (_, i) => (
  i % 2 === 0
    ? { kind: 'narration', text: `第 ${i + 1} 段旁白。` }
    : { kind: 'say', speaker: '林昭', text: `第 ${i + 1} 句台词。` }
))
const richDraft = await appendTurns(draftRoot, '够了的章', richTurns, { scene: '站台', characters: ['林昭'] })
const fat = draftReadiness(richDraft.draft)
check('十轮素材就 ready', fat.ready === true, JSON.stringify(fat.reasons))
check('ready 时无提示原因', fat.reasons.length === 0, JSON.stringify(fat.reasons))
await rm(draftRoot, { recursive: true, force: true })

console.log('\n[16] 分镜视图')
const { renderStoryboard } = await import('../lib/preview.js')
const sbText = (s) => [{ type: 'text', text: s, styles: {} }]
const sbFrags = [
  { name: 'main', blocks: [
    { type: 'scene', props: { sceneName: '雨夜站台' } },
    { type: 'narration', props: {}, content: sbText('末班车还有十分钟。') },
    { type: 'dialogue', props: { characterName: '林昭' }, content: sbText('你来了。') },
    { type: 'dialogue', props: { characterName: '我' }, content: sbText('我来了。') },
    { type: 'branch', props: { title: '怎么回应', choices: JSON.stringify([{ mode: 'jump', text: '留下' }, { mode: 'jump', text: '离开' }]) } },
  ] },
  { name: '分支A_留下', blocks: [
    { type: 'scene', props: { sceneName: '站台' } },
    { type: 'dialogue', props: { characterName: '林昭' }, content: sbText('那就再站二十分钟。') },
    { type: 'endChapter', props: {} },
  ] },
  { name: '空片段', blocks: [] },
]
const sb = renderStoryboard(sbFrags)
check('镜头数正确（空片段跳过）', sb.includes('共 2 个镜头'), sb.split('\n').slice(-1)[0])
check('镜头标题带场景名', sb.includes('镜头 1 · 雨夜站台'), sb.split('\n')[0])
check('出场角色去重并合并', sb.includes('出场：林昭、我'), sb.split('\n')[0])
check('分支显示选项数', sb.includes('◆ 怎么回应（2 个）'), '')
check('开头 scene 不重复输出转场行', !sb.includes('场景转场：雨夜站台'), '')
check('没有镜头时给明确文案', renderStoryboard([{ name: 'x', blocks: [] }]) === '（没有可渲染的镜头）', '')

console.log('\n[17] 分支合流')
const mergeTree = {
  start: 'm1',
  characters: [{ name: '林昭' }, { name: '我' }],
  nodes: [
    { id: 'm1', type: 'say', speaker: '林昭', text: '选一个。' },
    { id: 'm2', type: 'choice', title: '怎么回应', options: [
      { text: '留下', next: 'm10' },
      { text: '离开', next: 'm10' },
      { text: '沉默', next: 'm20' },
    ] },
    { id: 'm10', type: 'narration', text: '合流点。' },
    { id: 'm11', type: 'say', speaker: '我', text: '都一样。' },
    { id: 'm20', type: 'say', speaker: '我', text: '我什么也没说。' },
    { id: 'm12', type: 'end', text: '结束。' },
  ],
}
const merged = compileTree(mergeTree)
const mergeChoices = JSON.parse(merged.fragments[0].blocks.find((b) => b.type === 'branch').props.choice ?? merged.fragments[0].blocks.find((b) => b.type === 'branch').props.choices)
check('指向同一目标的选项共享片段', mergeChoices[0].fragmentId === mergeChoices[1].fragmentId, mergeChoices.map((c) => c.fragmentId.slice(0, 6)).join(','))
check('指向不同目标的选项各自独立', mergeChoices[2].fragmentId !== mergeChoices[0].fragmentId, '')
check('合并后的片段总数合理（不再按路径复制）', merged.fragments.length <= 4, String(merged.fragments.length))
check('stats.merged 记了合流次数', merged.stats.merged === 1, String(merged.stats.merged))
check('合流片段名标出合流语义', merged.fragments.some((f) => f.name.startsWith('合流_')), merged.fragments.map((f) => f.name).join(','))
check('合流后内容不重复', JSON.stringify(merged.fragments).split('合流点。').length - 1 === 1, '')

console.log('\n[18] tree.characters 生效')
check('树里声明的角色被采用', merged.characters.length === 2, String(merged.characters.length))
check('不再触发「自动补建角色」警告', !merged.warnings.some((w) => w.includes('不在 characters 里')), JSON.stringify(merged.warnings))
const noCharTree = { start: 'x1', nodes: [{ id: 'x1', type: 'say', speaker: '无名', text: '嗨。' }] }
const noChar = compileTree(noCharTree)
check('没声明角色时才补建', noChar.characters.length === 1 && noChar.warnings.some((w) => w.includes('不在 characters 里')), JSON.stringify(noChar.warnings))

console.log('\n[19] 独立变量赋值（setver）')
const setvarTree = {
  start: 'v1',
  characters: [{ name: '林昭' }],
  nodes: [
    { id: 'v1', type: 'say', speaker: '林昭', text: '进来吧。' },
    { id: 'v2', type: 'setvar', key: '好感', op: '+=', value: 2 },
    { id: 'v3', type: 'setvar', key: 'hp', op: '=', aVar: 'hp', binOp: '-', b: 5 },
    { id: 'v4', type: 'setvar', key: '称号', op: '=', value: '旅人' },
    { id: 'v5', type: 'end', text: '完。' },
  ],
}
const sv = compileTree(setvarTree)
const svBlocks = sv.fragments.flatMap((f) => f.blocks).filter((b) => b.type === 'setver')
check('setvar 节点编译成 setver block', svBlocks.length === 3, String(svBlocks.length))
check('累加式：op 非 = 时 bKind 为 none',
  svBlocks[0].props.op === '+=' && svBlocks[0].props.bKind === 'none' && svBlocks[0].props.aLit === '2',
  JSON.stringify(svBlocks[0].props))
check('二元式：op 归为 = 并带 binOp',
  svBlocks[1].props.op === '=' && svBlocks[1].props.aKind === 'var' && svBlocks[1].props.binOp === '-' && svBlocks[1].props.bLit === '5',
  JSON.stringify(svBlocks[1].props))
check('字符串字面量原样写入', svBlocks[2].props.aLit === '旅人', JSON.stringify(svBlocks[2].props))

await rm(dir, { recursive: true, force: true })

async function addChapterSafe(projectDir, fragments, characters) {
  const { addChapter } = await import('../lib/project.js')
  return addChapter({ projectDir, chapterName: '开始', fragments, characters })
}

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
