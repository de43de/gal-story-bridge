/**
 * gal_chat_parse 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseChatLog, toScriptText } from '../lib/chatlog.js'
import { sessionTurns } from '../lib/session.js'
import { text, clip } from '../lib/toolkit.js'

export function registerChatParse(ctx) {
  ctx.tools.register({
    name: 'gal_chat_parse',
    description:
      '读取聊天记录并还原成「说话人 / 内容」轮次，供后续生成 galgame 剧情树。支持微信、QQ 导出文本、带时间戳的日志、JSON 数组，以及当前会话的对话。返回紧凑脚本与说话人统计。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '聊天记录文件路径（.txt / .json / .md）。与 text、source 三选一。' },
        text: { type: 'string', description: '直接给出的聊天记录原文。与 path、source 三选一。' },
        source: {
          type: 'string',
          enum: ['session'],
          description: 'source:"session" 表示取当前这段对话本身作为素材，此时忽略 path 与 text。',
        },
        format: {
          type: 'string',
          enum: ['auto', 'plain', 'wechat', 'qq', 'json'],
          description: '记录格式，默认 auto 自动识别。',
        },
        maxChars: { type: 'number', description: '返回脚本的字符上限，默认 12000。' },
        lastTurns: { type: 'number', description: 'source:"session" 时只取最后 N 条消息，适合长会话截取最近一段；不传表示全部。' },
        userLabel: { type: 'string', description: 'source:"session" 时用户消息的说话人名，默认「我」。' },
        assistantLabel: { type: 'string', description: 'source:"session" 时助手消息的说话人名，默认「你」。' },
        includeAssistant: { type: 'boolean', description: 'source:"session" 时是否收助手消息，默认 true；只想拿自己说的话时设 false。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      const maxChars = Number.isFinite(args.maxChars) && args.maxChars > 500 ? Math.floor(args.maxChars) : 12000
      let parsed = null

      if (args.source === 'session') {
        parsed = sessionTurns(exec.agent?.session, {
          lastTurns: args.lastTurns,
          userLabel: args.userLabel,
          assistantLabel: args.assistantLabel,
          includeAssistant: args.includeAssistant !== false,
        })
        if (!parsed) return '当前会话里没有可用的对话内容。换用 path 或 text 提供聊天记录。'
      } else if (typeof args.text === 'string' && args.text.trim()) {
        parsed = parseChatLog(args.text, { format: args.format ?? 'auto' })
      } else if (typeof args.path === 'string' && args.path.trim()) {
        const file = resolve(args.path.trim())
        let raw
        try {
          raw = await readFile(file, 'utf8')
        } catch (error) {
          return `读取失败：${file}\n${error.message}`
        }
        parsed = parseChatLog(raw, { format: args.format ?? 'auto' })
      } else {
        return '需要 path、text 或 source:"session" 其中一个。'
      }

      const script = toScriptText(parsed.turns, { maxChars })
      const payload = {
        format: parsed.format,
        stats: parsed.stats,
        speakers: parsed.speakers,
        truncated: script.truncated,
        script: script.text,
      }
      if (parsed.skipped) payload.skipped = parsed.skipped
      return clip(payload, maxChars + 4000)
    },
  })
}
