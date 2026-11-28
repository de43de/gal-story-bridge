/**
 * 生图链路测试 / 手动出图。
 *
 *   node test/imagegen.mjs probe
 *   node test/imagegen.mjs gen <projectDir> "<prompt>" [--kind background] [--template sdxl|zimage]
 *                             [--w 512] [--h 768] [--steps 8] [--name test]
 *   node test/imagegen.mjs manifest <projectDir>
 */
import { comfyProbe, comfyGenerate, defaultTemplate, NEGATIVE_DEFAULT } from '../lib/imagegen.js'
import { saveAsset, listAssets, readManifest } from '../lib/manifest.js'

const [command, ...rest] = process.argv.slice(2)

function flag(name, fallback) {
  const index = rest.indexOf(`--${name}`)
  if (index === -1) return fallback
  return rest[index + 1] ?? fallback
}

const positional = rest.filter((value, index) => {
  if (value.startsWith('--')) return false
  if (index > 0 && rest[index - 1].startsWith('--')) return false
  return true
})

if (command === 'probe') {
  const result = await comfyProbe(process.env.COMFYUI_URL || 'http://127.0.0.1:8188')
  console.log(JSON.stringify(result, null, 2))
  process.exit(result.online ? 0 : 2)
}

if (command === 'gen') {
  const projectDir = positional[0]
  const prompt = positional[1]
  if (!projectDir || !prompt) {
    console.error('用法: node test/imagegen.mjs gen <projectDir> "<prompt>" [--kind background] [--template sdxl]')
    process.exit(1)
  }
  const kind = flag('kind', 'background')
  const template = defaultTemplate(flag('template', 'sdxl'))
  const width = Number(flag('w', kind === 'character' ? 512 : 768))
  const height = Number(flag('h', kind === 'character' ? 768 : 512))
  const steps = Number(flag('steps', template.key === 'zimage' ? 8 : 10))

  const probe = await comfyProbe(process.env.COMFYUI_URL || 'http://127.0.0.1:8188')
  if (!probe.online) {
    console.error('ComfyUI 不在线:', probe.error)
    process.exit(2)
  }
  console.log(`backend=comfyui template=${template.key} ${width}x${height} steps=${steps}`)
  const started = Date.now()
  const result = await comfyGenerate({
    workflow: template.workflow,
    prompt,
    negative: NEGATIVE_DEFAULT,
    width,
    height,
    steps,
    prefix: `gal_${kind}_${Date.now()}`,
    timeoutMs: 600000,
  })
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)
  const record = await saveAsset(projectDir, {
    kind,
    name: flag('name', `${kind}-test-${Date.now()}`),
    buffer: result.buffer,
  })
  console.log(JSON.stringify({
    elapsedSec: Number(elapsed),
    bytes: result.buffer.length,
    seed: result.seed,
    saved: record.relativePath,
    hash: record.hash,
    abs: record.fullPath,
  }, null, 2))
  process.exit(0)
}

if (command === 'manifest') {
  const projectDir = positional[0]
  if (!projectDir) {
    console.error('用法: node test/imagegen.mjs manifest <projectDir>')
    process.exit(1)
  }
  console.log(JSON.stringify(await readManifest(projectDir), null, 2))
  console.log('--- 按目录 ---')
  console.log(JSON.stringify(await listAssets(projectDir), null, 2))
  process.exit(0)
}

console.error('未知命令。可用: probe | gen | manifest')
process.exit(1)
