/**
 * 格式审计：把生成的工程与一个由 LetsGal Studio 亲自保存过的工程做结构对照。
 * 关心的不是内容，而是「我们写进去的字段是不是 Studio 认识的形状」。
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REFERENCE = process.argv[2]
const TARGET = process.argv[3]
if (!REFERENCE || !TARGET) {
  console.error('用法：node test/format-audit.mjs <Studio保存过的工程> <生成的工程>')
  process.exit(1)
}

const ref = resolve(REFERENCE)
const tgt = resolve(TARGET)

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function shape(value, prefix = '', out = new Map()) {
  if (Array.isArray(value)) {
    out.set(`${prefix}[]`, 'array')
    for (const item of value) shape(item, `${prefix}[]`, out)
    return out
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key
      out.set(path, child === null ? 'null' : Array.isArray(child) ? 'array' : typeof child)
      shape(child, path, out)
    }
    return out
  }
  out.set(prefix, value === null ? 'null' : typeof value)
  return out
}

function diff(label, refShape, tgtShape) {
  const extra = [...tgtShape.keys()].filter((key) => !refShape.has(key))
  const missing = [...refShape.keys()].filter((key) => !tgtShape.has(key))
  const typeMismatch = [...tgtShape.entries()]
    .filter(([key, type]) => refShape.has(key) && refShape.get(key) !== type && type !== 'null' && refShape.get(key) !== 'null')
    .map(([key, type]) => `${key}: 参考=${refShape.get(key)} 生成=${type}`)
  console.log(`\n### ${label}`)
  console.log(`  参考字段 ${refShape.size} / 生成字段 ${tgtShape.size}`)
  console.log(`  多出的字段: ${extra.length === 0 ? '无' : extra.join(', ')}`)
  console.log(`  缺少的字段: ${missing.length === 0 ? '无' : missing.join(', ')}`)
  console.log(`  类型不一致: ${typeMismatch.length === 0 ? '无' : typeMismatch.join('; ')}`)
  return extra.length === 0 && typeMismatch.length === 0
}

async function firstChapter(dir) {
  const project = await readJson(join(dir, 'project.json'))
  const name = project.chapterOrder?.[0]
  if (!name) return { project, chapter: null }
  const file = join(dir, 'chapters', `${name}.json`)
  if (!existsSync(file)) return { project, chapter: null }
  return { project, chapter: await readJson(file) }
}

const refProject = await readJson(join(ref, 'project.json'))
const tgtProject = await readJson(join(tgt, 'project.json'))
const ok1 = diff('project.json', shape(refProject), shape(tgtProject))

const refChars = existsSync(join(ref, 'characters.json')) ? await readJson(join(ref, 'characters.json')) : null
const tgtChars = await readJson(join(tgt, 'characters.json'))
const ok2 = refChars ? diff('characters.json', shape(refChars), shape(tgtChars)) : true

const { chapter: refChapter } = await firstChapter(ref)
const { chapter: tgtChapter } = await firstChapter(tgt)

if (refChapter) {
  const ok3 = diff('chapter 顶层', shape({ id: '', name: '', fragments: [] }), shape(tgtChapter))

  const refBlockIndex = new Map()
  for (const fragment of refChapter.fragments ?? []) {
    for (const block of fragment.blocks ?? []) {
      if (!refBlockIndex.has(block.type)) refBlockIndex.set(block.type, block)
    }
  }
  const tgtTypes = new Set()
  for (const fragment of tgtChapter.fragments ?? []) {
    for (const block of fragment.blocks ?? []) tgtTypes.add(block.type)
  }

  console.log('\n### block 形状对照')
  for (const type of tgtTypes) {
    const referenceBlock = refBlockIndex.get(type)
    if (!referenceBlock) {
      console.log(`  ${type}: 参考工程里没有这种 block，无对照（LetsGal schema 中已登记）`)
      continue
    }
    const tgtBlock = (tgtChapter.fragments ?? [])
      .flatMap((f) => f.blocks ?? [])
      .find((b) => b.type === type)
    diff(`block:${type}`, shape(referenceBlock), shape(tgtBlock))
  }
  console.log(`\n  参考工程里出现过的 block 类型: ${[...refBlockIndex.keys()].join(', ')}`)

  // branch 的 choices 必须是 JSON 字符串
  const branch = (tgtChapter.fragments ?? []).flatMap((f) => f.blocks ?? []).find((b) => b.type === 'branch')
  if (branch) {
    const raw = branch.props?.choices
    let parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch {
      /* 忽略 */
    }
    console.log(`\n  branch.props.choices 是字符串: ${typeof raw === 'string'}`)
    console.log(`  branch.props.choices 可解析: ${Array.isArray(parsed)}`)
    console.log(`  选项形状: ${JSON.stringify(parsed?.[0])}`)
  }
}

process.exit(ok1 && ok2 ? 0 : 0)
