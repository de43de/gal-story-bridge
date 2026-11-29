/**
 * LetsGal Studio 工程读写。
 *
 * 工程结构（依据 LetsGal Studio 1.11.0 实际工程）：
 *   <projectDir>/project.json
 *   <projectDir>/characters.json
 *   <projectDir>/chapters/<章节名>.json
 *   <projectDir>/assets/.manifest.json
 *   <projectDir>/ui/@avg.internal.default-shell/choice-dialog.json
 *   <projectDir>/.studio/state.json
 */
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { safeName } from './blocks.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ASSET_DIR = join(HERE, '..', 'assets')

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

export function projectDocument(input) {
  const {
    name,
    description = '',
    resolution = { width: 1920, height: 1080 },
    chapterOrder = [],
    chapterTreeOrder = [],
  } = input
  return {
    id: randomUUID(),
    version: '1.0.0',
    engineVersion: '1.0.0',
    name,
    description,
    resolution: {
      width: Number(resolution.width) || 1920,
      height: Number(resolution.height) || 1080,
    },
    backgroundColor: '#000000',
    window: {
      lockAspectRatio: false,
      allowMaximize: true,
      allowFullscreen: true,
      launchMode: 'windowed',
    },
    cursor: {
      mode: 'system',
      image: '',
      imagePixelRatio: 1,
      imageSize: { width: 24, height: 24 },
      hotspot: { x: 0, y: 0 },
      fallback: 'default',
      css: '',
      cssImagePixelRatio: 1,
      cssImageSize: { width: 24, height: 24 },
    },
    chapterOrder,
    chapterFolders: [],
    chapterTreeOrder,
    extensionStorageVersion: 1,
    extensions: {},
    extensionSettings: {},
    dataBindings: {},
    dynamicVisualAssets: [],
    graphicsRendering: {
      mode: 'auto',
      fixedScale: 1,
      autoMaxScale: 2,
      antialias: true,
      imageSampling: 'auto',
      frameRate: 60,
      effectQuality: 'high',
    },
  }
}

export function chapterDocument(input) {
  const { name, fragments } = input
  return {
    id: randomUUID(),
    name,
    fragments: fragments.map((fragment) => ({
      id: fragment.id ?? randomUUID(),
      name: fragment.name ?? 'fragment',
      blocks: Array.isArray(fragment.blocks) ? fragment.blocks : [],
    })),
  }
}

export function charactersDocument(characters) {
  return {
    version: 2,
    globalSettings: {},
    attributeTemplate: [],
    characters: (characters ?? []).map((character) => ({
      id: character.id ?? randomUUID(),
      name: character.name,
      expressions: Array.isArray(character.expressions) ? character.expressions : [],
      dialoguePortraitEnabled: character.dialoguePortraitEnabled === true,
    })),
  }
}

/** 草稿目录不算工程内容：先攒草稿、后建工程是正常顺序 */
const NON_CONTENT_DIRS = new Set(['.gal-drafts'])

export async function isNonEmptyDir(dir) {
  if (!existsSync(dir)) return false
  const entries = await readdir(dir)
  return entries.some((name) => !NON_CONTENT_DIRS.has(name))
}

async function readDefaultChoiceDialog() {
  try {
    return await readJson(join(ASSET_DIR, 'default-choice-dialog.json'))
  } catch {
    return null
  }
}

/**
 * 写入一个全新工程。
 * @returns {Promise<{projectDir:string, chapterFile:string, created:string[], warnings:string[]}>}
 */
export async function createProject(input) {
  const {
    projectDir,
    projectName,
    description = '',
    resolution,
    chapterName,
    fragments,
    characters = [],
    overwrite = false,
  } = input

  const dir = resolve(projectDir)
  const warnings = []
  const created = []

  if (existsSync(dir)) {
    const occupied = await isNonEmptyDir(dir)
    if (occupied) {
      const hasProject = existsSync(join(dir, 'project.json'))
      if (!overwrite || !hasProject) {
        throw new Error(`目标目录已存在且非空：${dir}。换一个目录，或用 mode:"addChapter" 往已有工程里加章节。`)
      }
      warnings.push('目标目录已有工程，按 overwrite 覆盖 project.json 与同名章节。')
    }
  }

  const chapter = chapterDocument({ name: chapterName, fragments })
  const chapterFile = join(dir, 'chapters', `${safeName(chapterName, '章节1')}.json`)
  const project = projectDocument({
    name: projectName,
    description,
    resolution,
    chapterOrder: [chapter.name],
    chapterTreeOrder: [{ type: 'chapter', id: chapter.id }],
  })

  await writeJson(join(dir, 'project.json'), project)
  created.push('project.json')

  await writeJson(chapterFile, chapter)
  created.push(`chapters/${basename(chapterFile)}`)

  await writeJson(join(dir, 'characters.json'), charactersDocument(characters))
  created.push('characters.json')

  await writeJson(join(dir, 'assets', '.manifest.json'), { version: 1, entries: {} })
  created.push('assets/.manifest.json')

  const choiceDialog = await readDefaultChoiceDialog()
  if (choiceDialog) {
    await writeJson(join(dir, 'ui', '@avg.internal.default-shell', 'choice-dialog.json'), choiceDialog)
    created.push('ui/@avg.internal.default-shell/choice-dialog.json')
  } else {
    warnings.push('缺少内置的选项框 UI 模板，Studio 首次打开时会用引擎默认样式。')
  }

  const mainFragment = chapter.fragments[0]
  await writeJson(join(dir, '.studio', 'state.json'), {
    activeChapterId: chapter.id,
    activeFragmentId: mainFragment?.id ?? '',
    openFragmentIds: mainFragment ? [mainFragment.id] : [],
    cursorBlockIndex: 0,
    cursorBlockIndexByFragment: mainFragment ? { [mainFragment.id]: 0 } : {},
    expandedChapterIds: [],
    expandedChapterFolderIds: [],
    storyTreeViewMode: 'basic',
  })
  created.push('.studio/state.json')

  return { projectDir: dir, chapterFile, created, warnings, chapterId: chapter.id }
}

/** 往已有工程追加一个章节（不触碰其它章节内容） */
export async function addChapter(input) {
  const { projectDir, chapterName, fragments, characters = [] } = input
  const dir = resolve(projectDir)
  const projectFile = join(dir, 'project.json')
  if (!existsSync(projectFile)) {
    throw new Error(`${dir} 里没有 project.json，不是 LetsGal 工程。新工程请用 mode:"new"。`)
  }
  const project = await readJson(projectFile)
  const warnings = []

  let name = safeName(chapterName, '章节1')
  const chapterOrder = Array.isArray(project.chapterOrder) ? [...project.chapterOrder] : []
  if (chapterOrder.includes(name)) {
    const stamped = safeName(`${name}_${Date.now().toString().slice(-4)}`, `${name}_2`)
    warnings.push(`章节名「${name}」已存在，改写为「${stamped}」。`)
    name = stamped
  }

  const chapter = chapterDocument({ name, fragments })
  const chapterFile = join(dir, 'chapters', `${name}.json`)
  await writeJson(chapterFile, chapter)

  chapterOrder.push(name)
  project.chapterOrder = chapterOrder
  const tree = Array.isArray(project.chapterTreeOrder) ? [...project.chapterTreeOrder] : []
  tree.push({ type: 'chapter', id: chapter.id })
  project.chapterTreeOrder = tree
  await writeJson(projectFile, project)

  // 合并角色：同名复用，新的追加
  const charactersFile = join(dir, 'characters.json')
  let merged = []
  if (existsSync(charactersFile)) {
    const current = await readJson(charactersFile)
    merged = Array.isArray(current.characters) ? [...current.characters] : []
  }
  const byName = new Map(merged.map((c) => [c.name, c]))
  for (const character of characters) {
    if (!byName.has(character.name)) {
      merged.push({
        id: character.id ?? randomUUID(),
        name: character.name,
        expressions: Array.isArray(character.expressions) ? character.expressions : [],
        dialoguePortraitEnabled: character.dialoguePortraitEnabled === true,
      })
      byName.set(character.name, character)
    }
  }
  await writeJson(charactersFile, { version: 2, globalSettings: {}, attributeTemplate: [], characters: merged })

  return { projectDir: dir, chapterFile, chapterId: chapter.id, warnings, chapterCount: chapterOrder.length }
}

/**
 * 校验一个工程的结构与引用完整性。
 */
export async function validateProject(projectDir) {
  const dir = resolve(projectDir)
  const issues = []
  const summary = { chapters: [], characters: 0, blocks: 0, fragments: 0 }

  const projectFile = join(dir, 'project.json')
  if (!existsSync(projectFile)) {
    return { ok: false, issues: [{ level: 'error', message: `${dir} 下没有 project.json` }], summary }
  }

  let project
  try {
    project = await readJson(projectFile)
  } catch (error) {
    return { ok: false, issues: [{ level: 'error', message: `project.json 无法解析：${error.message}` }], summary }
  }

  const chapterOrder = Array.isArray(project.chapterOrder) ? project.chapterOrder : []
  if (chapterOrder.length === 0) issues.push({ level: 'error', message: 'project.json 的 chapterOrder 是空的' })

  const characterIds = new Set()
  const characterNames = new Set()
  const charactersFile = join(dir, 'characters.json')
  if (existsSync(charactersFile)) {
    try {
      const doc = await readJson(charactersFile)
      for (const character of doc.characters ?? []) {
        if (character?.id) characterIds.add(character.id)
        if (character?.name) characterNames.add(character.name)
      }
      summary.characters = characterIds.size
    } catch (error) {
      issues.push({ level: 'error', message: `characters.json 无法解析：${error.message}` })
    }
  } else {
    issues.push({ level: 'warn', message: '没有 characters.json，含台词的章节会引用不到角色' })
  }

  for (const name of chapterOrder) {
    const chapterFile = join(dir, 'chapters', `${name}.json`)
    if (!existsSync(chapterFile)) {
      issues.push({ level: 'error', message: `chapterOrder 里的「${name}」没有对应文件 chapters/${name}.json` })
      continue
    }
    let chapter
    try {
      chapter = await readJson(chapterFile)
    } catch (error) {
      issues.push({ level: 'error', message: `chapters/${name}.json 无法解析：${error.message}` })
      continue
    }
    const fragments = Array.isArray(chapter.fragments) ? chapter.fragments : []
    if (fragments.length === 0) {
      issues.push({ level: 'error', message: `「${name}」没有任何片段` })
      continue
    }
    if (fragments[0]?.name !== 'main') {
      issues.push({ level: 'warn', message: `「${name}」的第一个片段不是 main（当前是「${fragments[0]?.name}」）` })
    }
    const fragmentIds = new Set(fragments.map((f) => f.id))
    const referenced = new Set()
    let blocks = 0

    for (const fragment of fragments) {
      if ((fragment.blocks ?? []).length === 0) {
        issues.push({ level: 'warn', message: `「${name}」/「${fragment.name}」是空片段（没有 block）` })
      }
      for (const block of fragment.blocks ?? []) {
        blocks += 1
        if (block?.type === 'dialogue') {
          const id = block?.props?.characterId
          if (!id) {
            issues.push({ level: 'warn', message: `「${name}」/「${fragment.name}」有 dialogue 没有 characterId` })
          } else if (!characterIds.has(id)) {
            issues.push({ level: 'error', message: `「${name}」/「${fragment.name}」引用了不存在的角色 id ${id}` })
          }
        }
        if (block?.type === 'branch') {
          let choices = []
          try {
            choices = JSON.parse(block?.props?.choices ?? '[]')
          } catch {
            issues.push({ level: 'error', message: `「${name}」/「${fragment.name}」的 branch.choices 不是合法 JSON` })
            continue
          }
          if (!Array.isArray(choices) || choices.length === 0) {
            issues.push({ level: 'warn', message: `「${name}」/「${fragment.name}」的 branch 没有选项` })
          }
          for (const choice of choices ?? []) {
            if (choice?.mode === 'jump' && choice?.fragmentId) {
              referenced.add(choice.fragmentId)
              if (!fragmentIds.has(choice.fragmentId)) {
                issues.push({ level: 'error', message: `「${name}」/「${fragment.name}」的选项指向当前章节不存在的片段 ${choice.fragmentId}` })
              }
            }
          }
        }
        if (block?.type === 'if') {
          for (const key of ['thenFragmentId', 'elseFragmentId']) {
            const target = block?.props?.[key]
            if (target) {
              referenced.add(target)
              if (!fragmentIds.has(target)) {
                issues.push({ level: 'error', message: `「${name}」/「${fragment.name}」的 ${key} 指向不存在的片段 ${target}` })
              }
            }
          }
        }
        if (block?.type === 'callFragment') {
          const target = block?.props?.fragmentId
          if (target) {
            referenced.add(target)
            if (!fragmentIds.has(target)) {
              issues.push({ level: 'error', message: `「${name}」/「${fragment.name}」的 callFragment 指向不存在的片段 ${target}` })
            }
          }
        }
      }
    }

    for (const fragment of fragments) {
      if (fragment === fragments[0]) continue
      if (!referenced.has(fragment.id)) {
        issues.push({ level: 'warn', message: `「${name}」的片段「${fragment.name}」没有任何 branch / if / callFragment 指向它（玩家无法到达）` })
      }
    }

    summary.blocks += blocks
    summary.fragments += fragments.length
    summary.chapters.push({ name, fragments: fragments.length, blocks })
  }

  const ok = !issues.some((issue) => issue.level === 'error')
  // 同一句提示在一个章节里常常重复几十次，聚合后更容易读
  const merged = []
  const seen = new Map()
  for (const issue of issues) {
    const key = `${issue.level}|${issue.message}`
    const hit = seen.get(key)
    if (hit) {
      hit.count += 1
      continue
    }
    const entry = { ...issue, count: 1 }
    seen.set(key, entry)
    merged.push(entry)
  }
  const normalized = merged.map((issue) => (
    issue.count > 1
      ? { level: issue.level, message: `${issue.message}（同一片段出现 ${issue.count} 次）` }
      : { level: issue.level, message: issue.message }
  ))
  return { ok, issues: normalized, summary }
}

/** 读取工程里已有角色（含 id / expressions），追加章节时要用它来沿用原有 id */
export async function readCharacters(projectDir) {
  const file = join(resolve(projectDir), 'characters.json')
  if (!existsSync(file)) return []
  try {
    const doc = await readJson(file)
    return (doc.characters ?? []).map((character) => ({
      id: character.id,
      name: character.name,
      expressions: Array.isArray(character.expressions) ? character.expressions : [],
      dialoguePortraitEnabled: character.dialoguePortraitEnabled === true,
    }))
  } catch {
    return []
  }
}

/** 读取工程概览，供生成前对齐角色与章节 */
export async function describeProject(projectDir) {
  const dir = resolve(projectDir)
  const projectFile = join(dir, 'project.json')
  if (!existsSync(projectFile)) return null
  const project = await readJson(projectFile)
  const chapters = []
  for (const name of project.chapterOrder ?? []) {
    const file = join(dir, 'chapters', `${name}.json`)
    if (!existsSync(file)) {
      chapters.push({ name, fragments: null })
      continue
    }
    const chapter = await readJson(file)
    chapters.push({
      name,
      fragments: (chapter.fragments ?? []).map((f) => ({ name: f.name, blocks: (f.blocks ?? []).length })),
    })
  }
  let characters = []
  const charactersFile = join(dir, 'characters.json')
  if (existsSync(charactersFile)) {
    const doc = await readJson(charactersFile)
    characters = (doc.characters ?? []).map((c) => ({ id: c.id, name: c.name }))
  }
  return {
    projectDir: dir,
    name: project.name,
    resolution: project.resolution,
    chapterOrder: project.chapterOrder ?? [],
    chapters,
    characters,
  }
}
