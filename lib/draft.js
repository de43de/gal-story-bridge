/**
 * 章节草稿（chapter draft）—— 跨轮次、跨会话累积的剧情素材。
 *
 * 为什么需要它：`sessionTurns` 只能读当前会话，上下文一旦被 compact，被压缩掉的部分
 * 就再也读不回来。草稿是这类素材唯一的持久副本。
 *
 * 存在哪：`<projectDir>/.gal-drafts/<safeName(章节名)>.json`
 *   - 不放 `.studio/`：那里由 Studio 自己管，会被历史提交与扫描碰到
 *   - 不放 `assets/`：资源清单只认白名单目录，草稿不是资源
 *   - 不放 profile 数据目录：草稿属于某个工程，跟着工程走才能迁移
 *
 * 形状（v1，刻意保持扁平、可读、可手改）：
 * {
 *   "version": 1,
 *   "chapterName": "第一章",
 *   "createdAt": 1795900000000,
 *   "updatedAt": 1795900100000,
 *   "meta": { "scene": "", "characters": ["林昭"], "note": "" },
 *   "sources": [{ "from": "session", "at": 1795900000000, "turns": 12 }],
 *   "turns": [{ "kind": "say" | "narration", "speaker": "林昭" | null, "text": "……" }]
 * }
 */
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { safeName } from './blocks.js'

export const DRAFT_VERSION = 1
export const DRAFT_DIR = '.gal-drafts'
/** 单份草稿的上限，超了就提示先成章 */
export const DRAFT_LIMITS = { turns: 2000, chars: 200000 }

/** 去掉 UTF-8 BOM —— PowerShell 的 Set-Content -Encoding UTF8 会写它，JSON 带 BOM 解析必然失败 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export function draftDir(projectDir) {
  return join(resolve(projectDir), DRAFT_DIR)
}

export function draftPath(projectDir, chapterName) {
  return join(draftDir(projectDir), `${safeName(chapterName, 'chapter')}.json`)
}

export function emptyDraft(chapterName) {
  const now = Date.now()
  return {
    version: DRAFT_VERSION,
    chapterName,
    createdAt: now,
    updatedAt: now,
    meta: { scene: '', characters: [], note: '' },
    sources: [],
    turns: [],
  }
}

/**
 * 读草稿。缺失、损坏、版本不符都返回空草稿并带原因，绝不抛错也绝不覆盖原文件。
 * @returns {Promise<{draft: object, status: 'ok'|'missing'|'corrupt'|'version', issue?: string}>}
 */
export async function readDraft(projectDir, chapterName) {
  const file = draftPath(projectDir, chapterName)
  if (!existsSync(file)) {
    return { draft: emptyDraft(chapterName), status: 'missing' }
  }
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    return { draft: emptyDraft(chapterName), status: 'corrupt', issue: `读取失败：${error.message}` }
  }
  let parsed
  try {
    parsed = JSON.parse(stripBom(raw))
  } catch (error) {
    return { draft: emptyDraft(chapterName), status: 'corrupt', issue: `JSON 解析失败：${error.message}` }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { draft: emptyDraft(chapterName), status: 'corrupt', issue: '顶层不是对象' }
  }
  if (Number(parsed.version) !== DRAFT_VERSION) {
    return { draft: emptyDraft(chapterName), status: 'version', issue: `草稿版本 ${parsed.version}，当前只认 ${DRAFT_VERSION}` }
  }
  return {
    draft: {
      version: DRAFT_VERSION,
      chapterName: typeof parsed.chapterName === 'string' && parsed.chapterName ? parsed.chapterName : chapterName,
      createdAt: Number(parsed.createdAt) || Date.now(),
      updatedAt: Number(parsed.updatedAt) || Date.now(),
      meta: normalizeMeta(parsed.meta),
      sources: Array.isArray(parsed.sources) ? parsed.sources.filter((s) => s && typeof s === 'object') : [],
      turns: Array.isArray(parsed.turns) ? parsed.turns.filter(isTurn).map(normalizeTurn) : [],
    },
    status: 'ok',
  }
}

function isTurn(turn) {
  return Boolean(turn) && typeof turn === 'object' && typeof turn.text === 'string' && turn.text.trim() !== ''
}

export function normalizeTurn(turn) {
  const kind = turn.kind === 'narration' ? 'narration' : 'say'
  const speaker = typeof turn.speaker === 'string' && turn.speaker.trim() ? turn.speaker.trim() : null
  return {
    kind: speaker === null ? 'narration' : kind,
    speaker: speaker === null ? null : speaker,
    text: String(turn.text).trim(),
  }
}

function normalizeMeta(meta) {
  const source = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}
  return {
    scene: typeof source.scene === 'string' ? source.scene : '',
    characters: Array.isArray(source.characters)
      ? [...new Set(source.characters.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim()))]
      : [],
    note: typeof source.note === 'string' ? source.note : '',
  }
}

/** 草稿统计：轮数、字数、说话人 */
export function draftStats(draft) {
  const turns = Array.isArray(draft?.turns) ? draft.turns : []
  const speakers = new Map()
  let chars = 0
  for (const turn of turns) {
    chars += turn.text.length
    if (turn.speaker) speakers.set(turn.speaker, (speakers.get(turn.speaker) ?? 0) + 1)
  }
  return {
    turns: turns.length,
    chars,
    speakers: [...speakers.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  }
}

/**
 * 追加轮次。原子写：先写 .tmp 再 rename，进程被杀也不会留下半份草稿。
 * @returns {Promise<{draft: object, added: number, skipped: number, stats: object, warnings: string[]}>}
 */
export async function appendTurns(projectDir, chapterName, turns, meta) {
  const { draft, status, issue } = await readDraft(projectDir, chapterName)
  const warnings = []
  if (status === 'corrupt' || status === 'version') {
    warnings.push(`旧草稿不可用（${issue}），已从空草稿重新累积；原文件保留未动。`)
  }

  const incoming = (Array.isArray(turns) ? turns : []).filter(isTurn).map(normalizeTurn)
  const next = { ...draft, chapterName }
  next.meta = normalizeMeta({
    scene: meta?.scene ?? draft.meta.scene,
    characters: [...draft.meta.characters, ...(Array.isArray(meta?.characters) ? meta.characters : [])],
    note: typeof meta?.note === 'string' && meta.note.trim() ? meta.note.trim() : draft.meta.note,
  })

  let added = 0
  let skipped = 0
  for (const turn of incoming) {
    const before = draftStats(next)
    if (before.turns >= DRAFT_LIMITS.turns) {
      warnings.push(`草稿已达 ${DRAFT_LIMITS.turns} 轮上限，后续 ${incoming.length - added} 条未写入；请先成章。`)
      skipped += incoming.length - added
      break
    }
    if (before.chars + turn.text.length > DRAFT_LIMITS.chars) {
      warnings.push(`草稿已达 ${DRAFT_LIMITS.chars} 字上限，后续内容未写入；请先成章。`)
      skipped += incoming.length - added
      break
    }
    next.turns = [...next.turns, turn]
    added += 1
  }

  if (added > 0) {
    next.updatedAt = Date.now()
    next.sources = [...next.sources, { from: meta?.from ?? 'manual', at: Date.now(), turns: added }]
    await writeDraft(projectDir, next)
  }

  return { draft: next, added, skipped, stats: draftStats(next), warnings }
}

/** 原子写：tmp → rename；写入前确保没有 BOM */
export async function writeDraft(projectDir, draft) {
  const file = draftPath(projectDir, draft.chapterName)
  await mkdir(dirname(file), { recursive: true })
  const payload = `${JSON.stringify(draft, null, 2)}\n`
  if (payload.charCodeAt(0) === 0xfeff) {
    throw new Error('草稿序列化后以 BOM 开头，拒绝写入')
  }
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, payload, 'utf8')
  await rename(tmp, file)
  return file
}

/** 删除草稿（成章成功后调用） */
export async function clearDraft(projectDir, chapterName) {
  const file = draftPath(projectDir, chapterName)
  if (!existsSync(file)) return false
  try {
    await unlink(file)
    return true
  } catch {
    return false
  }
}

/**
 * 把草稿压成默认的线性剧情树（无分支）。
 * 分支只能由调用方在成章时显式给 tree —— 草稿本身永远不产生跳转语义。
 */
export function draftToTree(draft, options = {}) {
  const turns = Array.isArray(draft?.turns) ? draft.turns : []
  const nodes = turns.map((turn, index) => (
    turn.kind === 'narration' || !turn.speaker
      ? { id: `d${index + 1}`, type: 'narration', text: turn.text }
      : { id: `d${index + 1}`, type: 'say', speaker: turn.speaker, text: turn.text }
  ))
  // compileTree 要的是 [{ name }]，纯字符串会被当成「没声明」而重复补建角色
  const characters = (draft?.meta?.characters ?? [])
    .map((name) => (typeof name === 'string' ? { name: name.trim() } : name))
    .filter((character) => character && typeof character.name === 'string' && character.name !== '')
  return {
    characters,
    start: nodes[0]?.id,
    nodes,
  }
}

/** 草稿是否已经足够成章（给助手的一个软判据，不是硬阈值） */
export function draftReadiness(draft) {
  const stats = draftStats(draft)
  const characters = draft?.meta?.characters ?? []
  const speakerNames = stats.speakers.map((s) => s.name)
  const named = [...new Set([...characters, ...speakerNames])]
  const reasons = []
  if (named.length === 0) reasons.push('还没有具名角色')
  if (!draft?.meta?.scene) reasons.push('还没有明确的地点/场景')
  if (stats.turns < 8) reasons.push(`只有 ${stats.turns} 轮，叙事张力还不够`)
  return {
    ready: reasons.length === 0,
    reasons,
    stats,
    named,
  }
}
