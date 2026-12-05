/**
 * gal_draft_append 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { sessionTurns } from '../lib/session.js'
import { appendTurns, draftReadiness, draftPath } from '../lib/draft.js'
import { text, clip } from '../lib/toolkit.js'

export function registerDraftAppend(ctx) {
  ctx.tools.register({
    name: 'gal_draft_append',
    description:
      '把聊天内容追加进「章节草稿」。草稿是跨轮次、跨会话的持久素材层（<工程>/.gal-drafts/<章节>.json），'
      + '上下文被压缩后仍然保留。source:"session" 可直接把当前会话最近 N 条落进草稿——用户只管聊，助手负责记。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。目录不存在时会创建（草稿先于工程是允许的）。' },
        chapterName: { type: 'string', description: '章名，草稿按章名分槽。' },
        source: {
          type: 'string',
          enum: ['session'],
          description: 'source:"session" 表示从当前会话取素材；此时忽略 turns。',
        },
        lastTurns: { type: 'number', description: 'source:"session" 时取最近 N 条，默认 20。' },
        turns: {
          type: 'array',
          description: '直接给素材：[{kind:"say"|"narration", speaker?, text}]。与 source 二选一。',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['say', 'narration'] },
              speaker: { type: 'string' },
              text: { type: 'string' },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
        scene: { type: 'string', description: '这一章的地点/场景，用于就绪判据。' },
        characters: { type: 'array', items: { type: 'string' }, description: '具名角色，可多次追加。' },
        note: { type: 'string', description: '给作者自己的备注。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args, exec) {
      let turns = Array.isArray(args.turns) ? args.turns : []
      let from = 'manual'

      if (args.source === 'session') {
        const lastTurns = Number.isFinite(args.lastTurns) && args.lastTurns > 0 ? Math.floor(args.lastTurns) : 20
        const parsed = sessionTurns(exec.agent?.session, { lastTurns })
        if (!parsed) return '当前会话里没有可用的对话内容。改用 turns 直接给素材。'
        turns = parsed.turns
        from = 'session'
      }

      if (turns.length === 0) return '没有可追加的内容：给 turns，或 source:"session"。'

      try {
        const result = await appendTurns(args.projectDir, args.chapterName, turns, {
          scene: args.scene,
          characters: Array.isArray(args.characters) ? args.characters : [],
          note: args.note,
          from,
        })
        const readiness = draftReadiness(result.draft)
        return clip({
          draftFile: draftPath(args.projectDir, args.chapterName),
          from,
          added: result.added,
          skipped: result.skipped,
          stats: result.stats,
          meta: result.draft.meta,
          readiness,
          warnings: result.warnings.length > 0 ? result.warnings : undefined,
          next: readiness.ready
            ? '素材够了，可以 gal_chapter_finalize 成章。'
            : `还差：${readiness.reasons.join('；')}`,
        }, 4000)
      } catch (error) {
        return `写草稿失败：${error.message}`
      }
    },
  })
}
