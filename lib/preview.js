/**
 * 把编译出来的 fragments 渲染成可读剧本。
 * 用途：不打开 LetsGal Studio 也能核对生成结果。
 */

export function blockText(block) {
  const content = Array.isArray(block?.content) ? block.content : []
  return content
    .filter((part) => part?.type === 'text')
    .map((part) => part.text ?? '')
    .join('')
    .trim()
}

export function renderPreview(fragments, limit = 40) {
  const lines = []
  let cut = false
  for (const fragment of fragments) {
    if (lines.length >= limit) { cut = true; break }
    lines.push(`【${fragment.name}】`)
    for (const block of fragment.blocks ?? []) {
      if (lines.length >= limit) { cut = true; break }
      const type = block?.type
      if (type === 'narration' || type === 'storyParagraph') {
        lines.push(`  ${blockText(block)}`)
      } else if (type === 'dialogue') {
        lines.push(`  ${block?.props?.characterName ?? '?'}：${blockText(block)}`)
      } else if (type === 'branch') {
        lines.push(`  ◆ ${block?.props?.title || '选项'}`)
        let choices = []
        try {
          choices = JSON.parse(block?.props?.choices ?? '[]')
        } catch {
          choices = []
        }
        choices.forEach((choice, index) => {
          lines.push(`    ${String.fromCharCode(65 + index)}. ${choice?.text ?? ''}`)
        })
      } else if (type === 'endChapter') {
        lines.push('  — 本章结束 —')
      } else if (type === 'comment') {
        lines.push(`  // ${blockText(block)}`)
      } else if (type) {
        lines.push(`  [${type}]`)
      }
    }
  }
  if (cut) lines.push('…（预览已截断）')
  return lines.join('\n')
}

/** 从 fragment 的 blocks 里读场景名（scene block 的 props 形状在 Studio 侧不定，尽力而为） */
function sceneOf(blocks) {
  for (const block of blocks ?? []) {
    if (block?.type !== 'scene') continue
    const props = block?.props ?? {}
    for (const key of ['sceneName', 'name', 'label', 'title']) {
      if (typeof props[key] === 'string' && props[key].trim()) return props[key].trim()
    }
    if (typeof props.sceneId === 'string' && props.sceneId.trim()) return props.sceneId.trim()
  }
  return ''
}

function castOf(blocks) {
  const names = []
  for (const block of blocks ?? []) {
    if (block?.type !== 'dialogue') continue
    const name = block?.props?.characterName
    if (typeof name === 'string' && name.trim() && !names.includes(name.trim())) names.push(name.trim())
  }
  return names
}

/**
 * 分镜视图：一个 fragment 视为一个镜头（连续时空单元）。
 * 不做独立的镜头数据结构 —— 镜头只是阅读视角，落盘仍然是 chapters/*.json。
 *
 *   node test/... → renderStoryboard(fragments)
 */
export function renderStoryboard(fragments, options = {}) {
  const limit = Number.isFinite(options.limit) ? options.limit : 200
  const lines = []
  let shotIndex = 0

  for (const fragment of fragments ?? []) {
    const blocks = fragment.blocks ?? []
    if (blocks.length === 0) continue
    shotIndex += 1
    if (lines.length >= limit) { lines.push('…（分镜已截断）'); break }

    const scene = sceneOf(blocks) || '未标注场景'
    const cast = castOf(blocks)
    lines.push(`镜头 ${shotIndex} · ${scene}${cast.length > 0 ? `　出场：${cast.join('、')}` : ''}`)

    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]
      if (lines.length >= limit) { lines.push('…（分镜已截断）'); break }
      const type = block?.type
      // 开头的 scene 已经写进镜头标题，不再单独输出转场行
      if (type === 'scene' && index === 0) continue
      if (type === 'narration' || type === 'storyParagraph') {
        lines.push(`  ${blockText(block)}`)
      } else if (type === 'dialogue') {
        lines.push(`  ${block?.props?.characterName ?? '?'}：${blockText(block)}`)
      } else if (type === 'branch') {
        let choices = []
        try {
          choices = JSON.parse(block?.props?.choices ?? '[]')
        } catch {
          choices = []
        }
        lines.push(`  ◆ ${block?.props?.title || '选项'}（${choices.length} 个）`)
      } else if (type === 'scene') {
        lines.push(`  — 场景转场：${sceneOf([block]) || '?'} —`)
      } else if (type === 'endChapter') {
        lines.push('  — 本章结束 —')
      } else if (type === 'wait' || type === 'curtain' || type === 'camera') {
        lines.push(`  [${type}]`)
      }
    }
    lines.push('')
  }

  if (shotIndex === 0) return '（没有可渲染的镜头）'
  lines.push(`共 ${shotIndex} 个镜头`)
  return lines.join('\n')
}
