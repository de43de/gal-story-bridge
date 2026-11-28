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
