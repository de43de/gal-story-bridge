#!/usr/bin/env node
/**
 * gal-story —— 不经过 Host 的命令行入口。
 *
 * 用途：Host 插件改动要重启 DSH 才加载新代码；这个 CLI 直接调用同一套 lib，
 * 立刻可用，也方便写进脚本或 CI。
 *
 *   node bin/gal-story.mjs chat <文件|-> [--format auto|wechat|qq|plain|json] [--max 12000]
 *   node bin/gal-story.mjs build <剧情树.json> --dir <工程目录> [--chapter 名] [--project 名]
 *                                              [--mode new|addChapter] [--overwrite] [--desc 简介]
 *   node bin/gal-story.mjs check <工程目录>
 *   node bin/gal-story.mjs demo <工程目录>
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stdin } from 'node:process'
import { parseChatLog, toScriptText } from '../lib/chatlog.js'
import { compileTree } from '../lib/tree.js'
import { createProject, addChapter, validateProject, describeProject, readCharacters } from '../lib/project.js'
import { renderPreview } from '../lib/preview.js'
import { KIND_DIR, saveAsset } from '../lib/manifest.js'
import { comfyProbe, comfyGenerate, apiGenerate, defaultTemplate, NEGATIVE_DEFAULT } from '../lib/imagegen.js'

const HERE = dirname(fileURLToPath(import.meta.url))

function usage(code = 1) {
  console.error(`用法：
  gal-story chat <文件|-> [--format auto|wechat|qq|plain|json] [--max 12000]
  gal-story build <剧情树.json> --dir <工程目录> [--chapter 名] [--project 名]
                              [--mode new|addChapter] [--overwrite] [--desc 简介] [--preview]
  gal-story check <工程目录>
  gal-story demo <工程目录> [--preview]
  gal-story image <工程目录> "<prompt>" [--kind background|character|cg|ui] [--template sdxl|zimage]
                 [--w 1024] [--h 1536] [--steps 28] [--seed 123] [--count 1] [--name 文件名]
                 [--backend auto|comfyui|api] [--negative "..."] [--checkpoint 文件名]`)
  process.exit(code)
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      index += 1
    }
  }
  return { positional, flags }
}

async function readStdin() {
  const chunks = []
  for await (const chunk of stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function cmdChat(positional, flags) {
  const source = positional[0]
  if (!source) usage()
  const raw = source === '-' ? await readStdin() : await readFile(resolve(source), 'utf8')
  const parsed = parseChatLog(raw, { format: flags.format ?? 'auto' })
  const maxChars = Number(flags.max) || 12000
  const script = toScriptText(parsed.turns, { maxChars })
  console.log(script.text)
  console.error(`\n— 格式 ${parsed.format} · ${parsed.stats.turns} 轮 · 说话人 ${parsed.speakers.map((s) => `${s.name}(${s.count})`).join(', ') || '无'}${script.truncated ? ' · 已截断' : ''}`)
  return script.truncated ? 0 : 0
}

async function cmdBuild(positional, flags) {
  const treePath = positional[0]
  const dir = flags.dir
  if (!treePath || !dir) usage()
  const tree = JSON.parse(await readFile(resolve(treePath), 'utf8'))
  const characters = Array.isArray(tree.characters) ? tree.characters : []
  const chapterName = flags.chapter ?? tree.chapter ?? tree.title ?? '第一章'
  const mode = flags.mode === 'addChapter' ? 'addChapter' : 'new'

  // 追加章节要沿用工程里已有的角色 id
  const seed = mode === 'addChapter' ? await readCharacters(resolve(dir)) : []
  const compiled = compileTree(tree, { characters: [...seed, ...characters] })
  const report = {
    mode,
    stats: compiled.stats,
    fragments: compiled.fragments.map((f) => ({ name: f.name, blocks: f.blocks.length })),
  }

  let result
  if (mode === 'addChapter') {
    result = await addChapter({
      projectDir: resolve(dir),
      chapterName,
      fragments: compiled.fragments,
      characters: compiled.characters,
    })
  } else {
    result = await createProject({
      projectDir: resolve(dir),
      projectName: flags.project ?? tree.project ?? chapterName,
      description: flags.desc ?? tree.description ?? '',
      resolution: tree.resolution,
      chapterName,
      fragments: compiled.fragments,
      characters: compiled.characters,
      overwrite: flags.overwrite === true,
    })
  }

  console.log(JSON.stringify({
    ...report,
    projectDir: result.projectDir,
    chapterFile: result.chapterFile,
    created: result.created,
    warnings: [...compiled.warnings, ...(result.warnings ?? [])],
  }, null, 2))

  if (flags.preview) {
    console.log('\n===== 剧本预览 =====')
    console.log(renderPreview(compiled.fragments))
  }
  return 0
}

async function cmdCheck(positional) {
  const dir = positional[0]
  if (!dir) usage()
  const report = await validateProject(resolve(dir))
  const overview = existsSync(join(resolve(dir), 'project.json')) ? await describeProject(resolve(dir)) : null
  console.log(JSON.stringify({ ...report, overview }, null, 2))
  return report.ok ? 0 : 2
}

async function cmdDemo(positional) {
  const dir = positional[0]
  if (!dir) usage()
  const tree = JSON.parse(await readFile(join(HERE, '..', 'test', 'fixtures', 'demo-tree.json'), 'utf8'))
  const compiled = compileTree(tree, { characters: [{ name: '林昭' }, { name: '我' }] })
  const result = await createProject({
    projectDir: resolve(dir),
    projectName: '雨夜站台',
    description: '由聊天记录改编的单章短篇：末班车前的十分钟。',
    chapterName: '雨夜站台',
    fragments: compiled.fragments,
    characters: compiled.characters,
    overwrite: true,
  })
  console.log(JSON.stringify({
    projectDir: result.projectDir,
    stats: compiled.stats,
    fragments: compiled.fragments.map((f) => ({ name: f.name, blocks: f.blocks.length })),
    warnings: compiled.warnings,
  }, null, 2))
  if (flags.preview) {
    console.log('\n===== 剧本预览 =====')
    console.log(renderPreview(compiled.fragments))
  }
  return 0
}

async function cmdImage(positional, flags) {
  const projectDir = positional[0]
  const prompt = positional[1]
  if (!projectDir || !prompt) usage()

  const kind = flags.kind ?? 'background'
  const dirName = KIND_DIR[kind]
  if (!dirName) {
    console.error(`kind「${kind}」没有对应目录。可用：${Object.keys(KIND_DIR).join(', ')}`)
    return 1
  }

  const template = defaultTemplate(flags.template ?? 'sdxl')
  const width = Number(flags.w ?? (kind === 'background' || kind === 'cg' ? 1920 : 1024))
  const height = Number(flags.h ?? (kind === 'background' || kind === 'cg' ? 1080 : 1536))
  const count = Math.max(1, Math.min(4, Number(flags.count ?? 1)))
  const comfyUrl = process.env.COMFYUI_URL || 'http://127.0.0.1:8188'
  const api = {
    baseUrl: process.env.GAL_IMAGE_API_BASE || process.env.OPENAI_BASE_URL || '',
    apiKey: process.env.GAL_IMAGE_API_KEY || process.env.OPENAI_API_KEY || '',
    model: process.env.GAL_IMAGE_API_MODEL || 'gpt-image-1',
  }

  let backend = flags.backend ?? 'auto'
  const probe = await comfyProbe(comfyUrl)
  if (backend === 'auto') backend = probe.online ? 'comfyui' : (api.baseUrl ? 'api' : '')
  if (!backend) {
    console.error('没有可用后端：ComfyUI 不在线，也没配 GAL_IMAGE_API_BASE')
    return 2
  }
  console.error(`backend=${backend} kind=${kind} ${width}x${height} count=${count}`)

  const saved = []
  const stamp = Date.now()
  for (let index = 1; index <= count; index += 1) {
    const name = flags.name
      ? (count > 1 ? `${flags.name}-${index}` : flags.name)
      : `${kind}-${stamp}${count > 1 ? `-${index}` : ''}`
    let buffer
    let seed
    if (backend === 'api') {
      const images = await apiGenerate({
        baseUrl: api.baseUrl,
        apiKey: api.apiKey,
        model: api.model,
        prompt,
        count: 1,
        size: `${Math.round(width)}x${Math.round(height)}`,
      })
      buffer = images[0].buffer
    } else {
      const result = await comfyGenerate({
        baseUrl: comfyUrl,
        workflow: template.workflow,
        prompt,
        negative: flags.negative ?? NEGATIVE_DEFAULT,
        width,
        height,
        seed: flags.seed !== undefined ? Number(flags.seed) + (index - 1) : undefined,
        steps: flags.steps !== undefined ? Number(flags.steps) : undefined,
        cfg: flags.cfg !== undefined ? Number(flags.cfg) : undefined,
        checkpoint: flags.checkpoint,
        prefix: `gal_${kind}_${stamp}`,
      })
      buffer = result.buffer
      seed = result.seed
    }
    const record = await saveAsset(projectDir, { kind, dir: dirName, name, buffer })
    saved.push({ path: record.relativePath, hash: record.hash, size: record.size, seed })
    console.error(`  saved ${record.relativePath} (${record.size} bytes)`)
  }
  console.log(JSON.stringify({ backend, kind, size: `${width}x${height}`, saved }, null, 2))
  return 0
}

const [command, ...rest] = process.argv.slice(2)
const { positional, flags } = parseArgs(rest)

let code = 1
switch (command) {
  case 'chat':
    code = await cmdChat(positional, flags)
    break
  case 'build':
    code = await cmdBuild(positional, flags)
    break
  case 'check':
    code = await cmdCheck(positional)
    break
  case 'demo':
    code = await cmdDemo(positional)
    break
  case 'image':
    code = await cmdImage(positional, flags)
    break
  case '-h':
  case '--help':
  case 'help':
    usage(0)
    break
  default:
    usage()
}

process.exit(code)
