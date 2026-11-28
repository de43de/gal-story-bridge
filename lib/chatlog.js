/**
 * 聊天记录解析：把各种导出文本还原成「说话人 / 内容」轮次。
 * 只做结构还原，不改写文字；剧情化改写交给模型。
 */

const TIME = String.raw`\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?`
const CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2})?`

// 微信：昵称 + 时间戳在一行，正文在下一行
const WECHAT_HEAD = new RegExp(`^(\\S.{0,40}?)\\s{1,6}(${TIME})\\s*$`)
// QQ：时间戳 + 昵称(号码)
const QQ_HEAD = new RegExp(`^(${TIME})\\s+(\\S.{0,40}?)(?:\\(\\d+\\)|<[^>]+>)?\\s*$`)
// 通用：昵称: 内容 / 昵称：内容
const SPEAKER_LINE = /^([^\s:：][^:：]{0,39})[:：]\s*(.*)$/
// 带时间前缀： [12:00] 昵称：内容 / (12:00) 昵称: 内容
const CLOCK_PREFIX = new RegExp(`^[\\[(（(](${CLOCK})[\\])）)]\\s*(.*)$`)

const NOISE = [
  /^-{2,}$/,
  /^={2,}$/,
  /^(以上是打招呼的内容|以下是新消息|消息已发出.*)$/,
  /^\[图片\]$/, /^\[表情\]$/, /^\[语音\]$/, /^\[视频\]$/, /^\[文件\]$/,
  /^\[动画表情\]$/, /^\[位置\]$/, /^\[链接\]$/, /^\[转账\]$/, /^\[红包\]$/,
]

function cleanLine(line) {
  return line.replace(/\u200b|\ufeff/g, '').replace(/\r/g, '').trimEnd()
}

function isNoise(line) {
  const text = line.trim()
  if (!text) return true
  return NOISE.some((pattern) => pattern.test(text))
}

function normalizeSpeaker(raw) {
  let name = String(raw ?? '').trim()
  name = name.replace(/[<（(][^>）)]*[>）)]\s*$/, '').trim()
  name = name.replace(/[：:]\s*$/, '').trim()
  return name
}

/** JSON 形式：数组 / {messages:[]} / {turns:[]} */
function parseJsonTurns(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  let list = null
  if (Array.isArray(data)) list = data
  else if (Array.isArray(data?.messages)) list = data.messages
  else if (Array.isArray(data?.turns)) list = data.turns
  else if (Array.isArray(data?.data)) list = data.data
  if (!list) return null

  const turns = []
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      if (typeof item === 'string' && item.trim()) turns.push({ kind: 'narration', speaker: null, text: item.trim() })
      continue
    }
    const speaker = normalizeSpeaker(item.speaker ?? item.name ?? item.from ?? item.role ?? item.user ?? item.sender ?? '')
    const body = item.text ?? item.content ?? item.message ?? item.msg ?? item.body ?? ''
    const value = typeof body === 'string' ? body.trim() : ''
    if (!value) continue
    const role = String(item.role ?? '').toLowerCase()
    const isNarration = !speaker || role === 'system' || role === 'narration'
    turns.push({ kind: isNarration ? 'narration' : 'say', speaker: speaker || null, text: value })
  }
  return turns
}

/**
 * @param {string} text 聊天记录原文
 * @param {{ format?: 'auto'|'plain'|'wechat'|'qq'|'json' }} options
 * @returns {{ turns: Array<{kind:'say'|'narration', speaker:string|null, text:string}>, speakers: Array<{name:string,count:number}>, format:string, stats:object }}
 */
export function parseChatLog(text, options = {}) {
  const format = options.format ?? 'auto'
  const source = String(text ?? '')

  if (format === 'json' || format === 'auto') {
    const fromJson = parseJsonTurns(source)
    if (fromJson) return finalize(fromJson, 'json')
  }

  const lines = source.split(/\n/).map(cleanLine)
  const turns = []
  let pendingHead = null

  const push = (kind, speaker, body) => {
    const value = String(body ?? '').trim()
    if (!value) return
    turns.push({ kind, speaker: speaker || null, text: value })
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (isNoise(line)) continue

    // 1) 微信 / QQ 的「头部行」，正文在后续行
    const wechat = line.match(WECHAT_HEAD)
    const qq = wechat ? null : line.match(QQ_HEAD)
    const head = wechat
      ? { speaker: normalizeSpeaker(wechat[1]), time: wechat[2] }
      : qq
        ? { speaker: normalizeSpeaker(qq[2]), time: qq[1] }
        : null

    if (head) {
      if (pendingHead) push('say', pendingHead.speaker, pendingHead.lines.join('\n'))
      pendingHead = { speaker: head.speaker, lines: [] }
      continue
    }

    if (pendingHead) {
      const speakerLine = line.match(SPEAKER_LINE)
      // 头部之后若出现「昵称：内容」，说明上一条属于上一段
      if (speakerLine && normalizeSpeaker(speakerLine[1]) !== pendingHead.speaker) {
        push('say', pendingHead.speaker, pendingHead.lines.join('\n'))
        pendingHead = null
      } else if (!speakerLine && /^[（(\[【]/.test(line)) {
        // 括号内容通常是动作 / 场景旁白，不属于上一位说话人
        push('say', pendingHead.speaker, pendingHead.lines.join('\n'))
        pendingHead = null
        push('narration', null, line)
        continue
      } else {
        pendingHead.lines.push(line)
        continue
      }
    }

    // 2) [12:00] 昵称：内容
    const clock = line.match(CLOCK_PREFIX)
    const rest = clock ? clock[2].trim() : line
    if (!rest) continue

    const speakerLine = rest.match(SPEAKER_LINE)
    if (speakerLine) {
      const speaker = normalizeSpeaker(speakerLine[1])
      const body = speakerLine[2]
      // URL 的 scheme、纯标点会被误判成说话人，这里排除掉
      const looksLikeScheme = /^(https?|ftp|file|mailto|ws|wss)$/i.test(speaker) || /^\/\//.test(speaker)
      if (speaker && !looksLikeScheme) {
        push('say', speaker, body)
        continue
      }
    }

    // 3) 无法识别说话人 → 旁白
    push('narration', null, rest)
  }

  if (pendingHead) push('say', pendingHead.speaker, pendingHead.lines.join('\n'))

  return finalize(turns, format === 'auto' ? 'plain' : format)
}

function finalize(turns, format) {
  const counter = new Map()
  for (const turn of turns) {
    if (turn.kind !== 'say' || !turn.speaker) continue
    counter.set(turn.speaker, (counter.get(turn.speaker) ?? 0) + 1)
  }
  const speakers = [...counter.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
  const chars = turns.reduce((sum, turn) => sum + turn.text.length, 0)
  return {
    turns,
    speakers,
    format,
    stats: {
      turns: turns.length,
      lines: turns.filter((t) => t.kind === 'say').length,
      narrations: turns.filter((t) => t.kind === 'narration').length,
      speakers: speakers.length,
      characters: chars,
    },
  }
}

/** 把解析结果压成可直接喂给模型的紧凑文本 */
export function toScriptText(turns, { maxChars = 20000 } = {}) {
  const lines = []
  let used = 0
  let truncated = false
  for (const turn of turns) {
    const line = turn.kind === 'say' ? `${turn.speaker}：${turn.text}` : `（旁白）${turn.text}`
    if (used + line.length > maxChars) {
      truncated = true
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return { text: lines.join('\n'), truncated, used }
}
