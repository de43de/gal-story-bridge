/**
 * 从当前会话读对话轮次。
 *
 * 可读面：`session.surface.nodes`（seq 数组）+ `session.eventAt(seq)`。
 *
 * 两种消息的 data 形状不一样，别混：
 *   'user/message'      → data 就是 UserMessage 本身（data.content）
 *   'assistant/message' → data 是 { turn, step, message, stream, usage }（正文在 data.message.content）
 *
 * 注入过滤：user/message 的正常 source 是 { kind: 'user' }；
 * 记忆插件、profile 注入会带自定义 kind（如 'feed-the-seek-profile'）。
 * 所以判据是「kind 存在且不是 'user'」，不是「kind 存在」。
 */

const TEXT_ONLY = new Set(['text'])

function contentText(data, depth = 0) {
  if (depth > 6 || data == null) return ''
  if (typeof data === 'string') return data.trim()
  if (Array.isArray(data)) {
    const parts = []
    for (const item of data) {
      if (item && typeof item === 'object' && typeof item.type === 'string' && !TEXT_ONLY.has(item.type)) continue
      const value = contentText(item, depth + 1)
      if (value) parts.push(value)
    }
    return parts.join('\n').trim()
  }
  if (typeof data !== 'object') return ''
  if (typeof data.text === 'string' && data.text.trim()) return data.text.trim()
  for (const key of ['content', 'message', 'blocks', 'parts']) {
    if (data[key] != null) {
      const found = contentText(data[key], depth + 1)
      if (found) return found
    }
  }
  return ''
}

function sourceKind(event) {
  const kind = event?.data?.source?.kind
  return typeof kind === 'string' ? kind : undefined
}

function isInjected(event) {
  const kind = sourceKind(event)
  // 'user' 是正常用户消息；没有 source 的老记录也照收；其它 kind 都是注入
  return kind !== undefined && kind !== 'user'
}

function bodyOf(event) {
  const data = event?.data
  if (!data) return ''
  if (event.type === 'user/message') return contentText(data.content ?? data)
  return contentText(data.message?.content ?? data.message ?? data)
}

/**
 * @param {object} session
 * @param {object} [options]
 * @param {number} [options.lastTurns] 只取最后 N 条消息；0 或不传表示全部
 * @param {string} [options.userLabel]
 * @param {string} [options.assistantLabel]
 * @param {boolean} [options.includeAssistant] 默认 true
 * @returns {{turns:Array, speakers:Array, format:'session', stats:object, skipped:object} | null}
 */
export function sessionTurns(session, options = {}) {
  const userLabel = options.userLabel ?? '我'
  const assistantLabel = options.assistantLabel ?? '你'
  const includeAssistant = options.includeAssistant !== false
  const lastTurns = Number.isFinite(options.lastTurns) && options.lastTurns > 0 ? Math.floor(options.lastTurns) : 0

  if (!session) return null
  const nodes = session?.surface?.nodes
  if (!Array.isArray(nodes) || typeof session.eventAt !== 'function') return null

  const collected = []
  const skipped = { injected: 0, empty: 0, assistant: 0 }

  for (const seq of nodes) {
    const event = session.eventAt(seq)
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message') continue

    if (type === 'user/message' && isInjected(event)) {
      skipped.injected += 1
      continue
    }
    if (type === 'assistant/message' && !includeAssistant) {
      skipped.assistant += 1
      continue
    }

    const text = bodyOf(event)
    if (!text) {
      skipped.empty += 1
      continue
    }
    collected.push({
      kind: 'say',
      speaker: type === 'user/message' ? userLabel : assistantLabel,
      text,
    })
  }

  if (collected.length === 0) return null
  const turns = lastTurns > 0 && collected.length > lastTurns ? collected.slice(-lastTurns) : collected

  const counter = new Map()
  for (const turn of turns) counter.set(turn.speaker, (counter.get(turn.speaker) ?? 0) + 1)
  const speakers = [...counter.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)

  return {
    turns,
    speakers,
    format: 'session',
    stats: {
      turns: turns.length,
      lines: turns.length,
      narrations: 0,
      speakers: speakers.length,
      characters: turns.reduce((sum, turn) => sum + turn.text.length, 0),
      collected: collected.length,
    },
    skipped,
  }
}
