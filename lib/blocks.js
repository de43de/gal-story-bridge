/**
 * LetsGal Studio (AVGPlus Engine) 存档格式：block 构造器。
 *
 * 格式依据 LetsGal Studio 1.11.0 内嵌的 block schema 与真实工程文件：
 *   block = { id, type, props, content? }
 *   content = [{ type: 'text', text, styles: {} }]
 * branch block 的 content 为 'none'，因此不写 content 字段。
 */
import { randomUUID } from 'node:crypto'

/** 支持的内置 block 类型（AI 可直通输出的白名单） */
export const BLOCK_TYPES = [
  'dialogue', 'narration', 'storyParagraph', 'comment', 'branch',
  'scene', 'destroyScene', 'showCharacter', 'updateCharacter', 'removeCharacter',
  'sound', 'stopSound', 'wait', 'curtain', 'camera', 'resetCamera',
  'particle', 'floatingText', 'hideFloatingText', 'playerInput', 'systemMessage',
  'if', 'callFragment', 'endChapter', 'returnToEntry', 'enterAutoPlay',
  'exitAutoPlay', 'switchDialogueStyle', 'switchParagraphStyle', 'portraitStyleRule',
  'showExtensionUI', 'hideExtensionUI', 'callExtensionFunction',
  'animateSprite', 'stageAnimation', 'stopVideo',
]

export const POSITIONS = ['left', 'center-left', 'center', 'center-right', 'right']
export const DISTANCES = ['far', 'middle', 'near']

export function textContent(text) {
  return [{ type: 'text', text: String(text ?? ''), styles: {} }]
}

function block(type, props, content) {
  const node = { id: randomUUID(), type, props: props ?? {} }
  if (content !== undefined) node.content = content
  return node
}

export function narrationBlock(text, extra = {}) {
  // voiceHash 是 TTS 运行时回填的字段；Studio 自己落盘时会写空串，这里保持一致。
  return block('narration', {
    disabled: false,
    keepDialogue: true,
    voiceHash: '',
    ...extra,
  }, textContent(text))
}

export function storyParagraphBlock(text, extra = {}) {
  return block('storyParagraph', { disabled: false, voiceHash: '', ...extra }, textContent(text))
}

export function commentBlock(text) {
  return block('comment', { disabled: false }, textContent(text))
}

export function dialogueBlock(input) {
  const {
    characterId,
    characterName,
    expression,
    position,
    distance,
    showCharacter = true,
    keepCharacter = true,
    keepDialogue = true,
    text,
  } = input
  const props = {
    disabled: false,
    characterId,
    characterName,
    showCharacter,
    keepCharacter,
    keepDialogue,
  }
  if (expression) props.expression = expression
  if (position) props.position = position
  if (distance) props.distance = distance
  return block('dialogue', props, textContent(text))
}

export function branchBlock({ title = '', choices }) {
  return block('branch', {
    branchId: randomUUID(),
    title,
    choices: JSON.stringify(choices),
  })
}

export function endChapterBlock() {
  return block('endChapter', {})
}

export function rawBlock(type, props, content) {
  return block(type, props, content)
}

/** 去掉 Studio 不接受的字符，供章节名 / 片段名使用 */
export function safeName(input, fallback = '未命名') {
  let name = String(input ?? '').trim()
  if (!name) name = fallback
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  name = name.replace(/\s+/g, ' ').trim()
  if (!name) name = fallback
  return name.slice(0, 60)
}
