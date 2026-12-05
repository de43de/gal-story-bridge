/**
 * LetsGal Studio 资源清单（assets/.manifest.json）读写。
 *
 * 格式（从 Studio 1.11.0 的 asset-manifest 校验代码还原）：
 *   { "version": 1, "entries": { "<md5-32hex>": { "path", "size", "updatedAt", "legacyPaths?", "voice?" } } }
 *
 * 两条硬规则：
 *   1. key 必须是文件内容的 MD5（32 位小写 hex），Studio 会重算校验，对不上就当资源不存在；
 *   2. path 相对 assets/，且第一段必须在 ASSET_DIRS 白名单里，否则整条被丢弃。
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Studio 硬编码的资源目录白名单（src 里叫 AN，注意是复数） */
export const ASSET_DIRS = [
  'backgrounds',
  'characters',
  'dynamic',
  'ui',
  'particles',
  'transitions',
  'bgm',
  'se',
  'voice',
  'fonts',
  'video',
]

/** kind → 目录 */
export const KIND_DIR = {
  background: 'backgrounds',
  backgrounds: 'backgrounds',
  character: 'characters',
  characters: 'characters',
  cg: 'backgrounds',
  ui: 'ui',
  particle: 'particles',
  transition: 'transitions',
  dynamic: 'dynamic',
}

const MD5_RE = /^[a-f0-9]{32}$/u

export function manifestPath(projectDir) {
  return join(resolve(projectDir), 'assets', '.manifest.json')
}

export async function readManifest(projectDir) {
  const file = manifestPath(projectDir)
  if (!existsSync(file)) return { version: 1, entries: {} }
  try {
    const doc = JSON.parse(await readFile(file, 'utf8'))
    const entries = doc && typeof doc.entries === 'object' && doc.entries !== null && !Array.isArray(doc.entries)
      ? doc.entries
      : {}
    const clean = {}
    for (const [key, value] of Object.entries(entries)) {
      if (!MD5_RE.test(key)) continue
      if (!value || typeof value.path !== 'string' || !value.path.trim()) continue
      clean[key.toLowerCase()] = value
    }
    return { version: 1, entries: clean }
  } catch {
    return { version: 1, entries: {} }
  }
}

export function md5Of(buffer) {
  return createHash('md5').update(buffer).digest('hex')
}

/** 规范化 path：必须 <dir>/<file> 且 dir 在白名单 */
export function normalizeAssetPath(path) {
  const raw = String(path ?? '').replace(/\\/gu, '/').replace(/^assets\//iu, '').trim()
  if (!raw || raw.startsWith('/') || /^[a-zA-Z]:/u.test(raw) || raw.includes('\0')) return null
  const parts = raw.split('/')
  if (parts.length < 2) return null
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) return null
  if (!ASSET_DIRS.includes(parts[0])) return null
  return raw
}

/**
 * 同一个工程的清单写入是「读 → 改 → 写」，两次并行 saveAsset 会互相覆盖：
 * 后写的把先写进去的条目冲掉，Studio 里就少一张图。按工程目录串行化即可。
 */
const writeQueues = new Map()

function serialized(key, task) {
  const previous = writeQueues.get(key) ?? Promise.resolve()
  const run = previous.then(() => task(), () => task())
  const tail = run.then(() => {}, () => {})
  writeQueues.set(key, tail)
  void tail.then(() => {
    if (writeQueues.get(key) === tail) writeQueues.delete(key)
  })
  return run
}

/**
 * 把一份缓冲区作为资源写入工程，并登记进清单。
 * @returns {Promise<{relativePath:string, fullPath:string, hash:string, size:number, replaced:boolean}>}
 */
export async function saveAsset(projectDir, input) {
  const root = resolve(projectDir)
  return serialized(root, () => writeAsset(root, input))
}

async function writeAsset(root, input) {
  const dirName = input.dir ?? KIND_DIR[input.kind ?? 'background'] ?? 'backgrounds'
  if (!ASSET_DIRS.includes(dirName)) {
    throw new Error(`资源目录「${dirName}」不在 Studio 白名单里（可用：${ASSET_DIRS.join(', ')}）`)
  }
  const fileName = sanitizeFileName(input.name ?? `asset-${Date.now()}`)
  const relativePath = `${dirName}/${fileName}`
  const normalized = normalizeAssetPath(relativePath)
  if (!normalized) throw new Error(`资源路径不合法：${relativePath}`)

  const fullPath = join(root, 'assets', ...normalized.split('/'))
  await mkdir(dirname(fullPath), { recursive: true })
  const existed = existsSync(fullPath)
  await writeFile(fullPath, input.buffer)

  const hash = md5Of(input.buffer)
  const size = input.buffer.length
  const manifest = await readManifest(root)
  manifest.entries[hash] = {
    path: normalized,
    size,
    updatedAt: Date.now(),
  }

  // 同一路径换了内容时，旧 hash 会指向同一文件但内容已不同，删掉避免重复条目
  for (const [key, value] of Object.entries(manifest.entries)) {
    if (key !== hash && value.path === normalized) delete manifest.entries[key]
  }

  const file = manifestPath(root)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  const written = await stat(fullPath)
  return { relativePath: normalized, fullPath, hash, size: written.size, replaced: existed }
}

export function sanitizeFileName(name) {
  let value = String(name ?? '').trim()
  if (!value) value = `asset-${Date.now()}`
  value = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/gu, '_')
  if (!/\.[a-zA-Z0-9]{2,5}$/u.test(value)) value = `${value}.png`
  return value.slice(0, 80)
}

/** 列出工程里已有资源，按目录分组 */
export async function listAssets(projectDir) {
  const manifest = await readManifest(projectDir)
  const byDir = {}
  for (const [hash, entry] of Object.entries(manifest.entries)) {
    const dir = entry.path.split('/')[0]
    if (!byDir[dir]) byDir[dir] = []
    byDir[dir].push({ hash, path: entry.path, size: entry.size, updatedAt: entry.updatedAt })
  }
  for (const dir of Object.keys(byDir)) byDir[dir].sort((a, b) => a.path.localeCompare(b.path))
  return byDir
}
