import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileTree } from '../lib/tree.js'
import { createProject, validateProject, describeProject } from '../lib/project.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const tree = JSON.parse(await readFile(join(HERE, 'fixtures', 'demo-tree.json'), 'utf8'))
const target = process.argv[2]
if (!target) {
  console.error('用法：node test/regen-demo.mjs <目标工程目录>')
  process.exit(1)
}

const compiled = compileTree(tree, { characters: [{ name: '林昭' }, { name: '我' }] })
const created = await createProject({
  projectDir: resolve(target),
  projectName: '雨夜站台',
  description: '由聊天记录改编的单章短篇：末班车前的十分钟。',
  chapterName: '雨夜站台',
  fragments: compiled.fragments,
  characters: compiled.characters,
  overwrite: true,
})

const dialogueCount = compiled.fragments
  .flatMap((f) => f.blocks)
  .filter((b) => b.type === 'dialogue').length
const withId = compiled.fragments
  .flatMap((f) => f.blocks)
  .filter((b) => b.type === 'dialogue' && b.props.characterId).length

console.log(JSON.stringify({
  projectDir: created.projectDir,
  stats: compiled.stats,
  fragments: compiled.fragments.map((f) => ({ name: f.name, blocks: f.blocks.length })),
  dialogue: `${withId}/${dialogueCount} 带 characterId`,
  warnings: compiled.warnings,
}, null, 2))

const report = await validateProject(created.projectDir)
console.log('validate:', JSON.stringify({ ok: report.ok, issues: report.issues, summary: report.summary }))
console.log('overview:', JSON.stringify(await describeProject(created.projectDir), null, 2))
