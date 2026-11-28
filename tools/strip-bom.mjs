/**
 * 扫描并移除文本文件里的 UTF-8 BOM。
 * PowerShell 5.1 的 Set-Content -Encoding UTF8 会写 BOM，JSON / YAML 带 BOM 会解析失败。
 *
 *   node tools/strip-bom.mjs <dir> [--dry]
 */
import { readdir, readFile, writeFile, stat } from 'node:fs/promises'
import { join, extname } from 'node:path'

const root = process.argv[2]
const dry = process.argv.includes('--dry')
if (!root) {
  console.error('用法: node tools/strip-bom.mjs <dir> [--dry]')
  process.exit(1)
}

const TEXT = new Set(['.json', '.yml', '.yaml', '.js', '.mjs', '.cjs', '.md', '.svg', '.txt'])
const SKIP = new Set(['node_modules', '.git', 'dist'])

const dirty = []
let scanned = 0

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await walk(full)
      continue
    }
    if (!TEXT.has(extname(entry.name).toLowerCase())) continue
    scanned += 1
    const buf = await readFile(full)
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      dirty.push(full)
      if (!dry) await writeFile(full, buf.subarray(3))
    }
  }
}

await walk(root)
console.log(`scanned ${scanned} files, BOM found in ${dirty.length}`)
for (const file of dirty) console.log(`  ${dry ? 'would fix' : 'fixed'}: ${file}`)
if (dirty.length === 0) console.log('  (none)')
