/**
 * @local/gal-story-bridge
 *
 * 把聊天内容 / 聊天记录变成 galgame 剧情树，并直接写成 LetsGal Studio 能打开
 * 的工程目录（只处理剧情树，不处理图片与音频素材）。
 *
 * 三个工具：
 *   gal_chat_parse    读聊天记录（文件 / 原文 / 当前会话），还原成说话人轮次
 *   gal_story_build   把剧情树编译成 LetsGal 工程（新建或追加章节）
 *   gal_project_check 校验工程结构与 fragment / character 引用完整性
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseChatLog, toScriptText } from './lib/chatlog.js'
import { sessionTurns } from './lib/session.js'
import { compileTree } from './lib/tree.js'
import { createProject, addChapter, validateProject, describeProject, readCharacters } from './lib/project.js'
import { renderPreview } from './lib/preview.js'

export const name = 'gal-story-bridge'
export const inject = ['tools']

const TREE_DOC = `剧情树对象：
{
  "start": "n1",
  "nodes": [
    { "id": "n1", "type": "narration", "text": "旁白/环境描写" },
    { "id": "n2", "type": "say", "speaker": "角色名", "text": "台词", "expression": "可选表情名", "position": "left|center-left|center|center-right|right" },
    { "id": "n3", "type": "choice", "title": "分支标题", "options": [
        { "text": "选项 A", "next": "n4" },
        { "text": "选项 B", "next": "n7" } ] },
    { "id": "n4", "type": "say", "speaker": "角色名", "text": "..." },
    { "id": "n7", "type": "end", "text": "可选收尾旁白" }
  ]
}
规则：
- id 可省略，省略时按数组顺序自动命名为 n1、n2…；start 省略则从第一个节点开始。
- 不带 next 的节点按数组顺序接到下一个节点；choice 的每个 option 必须写 next。
- 节点类型：narration（旁白）、say（角色台词，speaker 必须在 characters 里，否则自动补建）、story（整屏长文）、comment（作者注释，不参与运行）、choice（分支）、end（收尾并结束本章）、block（直通原始 block，用 {"type":"block","block":{"type":"camera","props":{...}}}）。
- speaker 用 characters[].name 里的名字，不要用角色的内部 id。`

function text(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

function clip(value, limit) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value)
  if (raw.length <= limit) return raw
  return `${raw.slice(0, limit)}\n…（已截断，共 ${raw.length} 字符）`
}

export function apply(ctx) {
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

  ctx.tools.register({
    name: 'gal_story_build',
    description:
      '把剧情树编译成 LetsGal Studio 工程并写入磁盘。mode:"new" 新建工程目录，mode:"addChapter" 往已有工程追加一章。只写剧情结构（章节片段与 block），不涉及图片音频素材。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。mode:"new" 时目录需不存在或为空。' },
        mode: {
          type: 'string',
          enum: ['new', 'addChapter'],
          description: 'new 新建工程（默认）；addChapter 往已有工程追加章节。',
        },
        projectName: { type: 'string', description: '工程名，mode:"new" 时使用。' },
        description: { type: 'string', description: '工程简介。' },
        chapterName: { type: 'string', description: '章节名，会成为 chapters/<章节名>.json。' },
        resolution: {
          type: 'object',
          properties: {
            width: { type: 'number' },
            height: { type: 'number' },
          },
          additionalProperties: false,
          description: '分辨率，默认 1920x1080。',
        },
        characters: {
          type: 'array',
          description: '角色表。name 会被台词里的 speaker 引用。',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              expressions: { type: 'array', items: { type: 'string' } },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        tree: {
          type: 'object',
          description: `${TREE_DOC}\n与 treeFile 二选一；两个都给时以 tree 为准。`,
          properties: {
            start: { type: 'string' },
            nodes: { type: 'array', items: { type: 'object' } },
          },
          required: ['nodes'],
        },
        treeFile: {
          type: 'string',
          description: '剧情树 JSON 文件路径。剧情很长时用它，避免把整棵树塞进参数。与 tree 二选一。',
        },
        preview: {
          type: 'boolean',
          description: '返回生成的剧本摘要（前 40 行），不打开 Studio 也能核对内容。默认 false。',
        },
        overwrite: { type: 'boolean', description: 'mode:"new" 且目录已有工程时是否覆盖。默认 false。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const mode = args.mode === 'addChapter' ? 'addChapter' : 'new'
      const characters = Array.isArray(args.characters) ? args.characters : []

      let tree = args.tree
      if (!tree && typeof args.treeFile === 'string' && args.treeFile.trim()) {
        const file = resolve(args.treeFile.trim())
        try {
          tree = JSON.parse(await readFile(file, 'utf8'))
        } catch (error) {
          return `读取剧情树文件失败：${file}\n${error.message}`
        }
      }
      if (!tree || !Array.isArray(tree.nodes)) {
        return '需要 tree 或 treeFile 其中一个，且必须含 nodes 数组。'
      }
      if (characters.length === 0 && Array.isArray(tree.characters)) {
        characters.push(...tree.characters)
      }

      // 追加章节时必须沿用工程里已有的角色 id，否则新章节的台词会指向不存在的角色
      let seed = []
      if (mode === 'addChapter') {
        try {
          seed = await readCharacters(args.projectDir)
        } catch (error) {
          return `读取已有角色失败：${error.message}`
        }
      }

      let compiled
      try {
        compiled = compileTree(tree, { characters: [...seed, ...characters] })
      } catch (error) {
        return `剧情树解析失败：${error.message}`
      }
      if (compiled.fragments.every((fragment) => fragment.blocks.length === 0)) {
        return '剧情树编译后没有任何 block，请检查 nodes 是否为空或 start 是否指向了不存在的节点。'
      }

      const extra = args.preview === true ? { preview: renderPreview(compiled.fragments) } : {}

      try {
        if (mode === 'addChapter') {
          const result = await addChapter({
            projectDir: args.projectDir,
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
          })
          return clip({
            mode,
            ...result,
            stats: compiled.stats,
            warnings: [...compiled.warnings, ...result.warnings],
            ...extra,
          }, 4000)
        }
        const result = await createProject({
          projectDir: args.projectDir,
          projectName: args.projectName || args.chapterName,
          description: args.description ?? '',
          resolution: args.resolution,
          chapterName: args.chapterName,
          fragments: compiled.fragments,
          characters: compiled.characters,
          overwrite: args.overwrite === true,
        })
        return clip({
          mode,
          ...result,
          stats: compiled.stats,
          warnings: [...compiled.warnings, ...result.warnings],
          ...extra,
          next: '在 LetsGal Studio 里用「打开工程」指向该目录即可看到剧情树。',
        }, 4000)
      } catch (error) {
        return `写入工程失败：${error.message}`
      }
    },
  })

  ctx.tools.register({
    name: 'gal_project_check',
    description:
      '检查 LetsGal 工程：章节文件是否齐全、main 片段是否存在、branch / if / callFragment 的 fragmentId 与 dialogue 的 characterId 是否都能解析。用于生成后验收或诊断打不开的工程。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。' },
        describe: { type: 'boolean', description: '同时返回章节与角色概览，默认 true。' },
      },
      required: ['projectDir'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const result = await validateProject(args.projectDir)
      const payload = { ...result }
      if (args.describe !== false) {
        try {
          payload.overview = await describeProject(args.projectDir)
        } catch (error) {
          payload.overview = { error: error.message }
        }
      }
      return clip(payload, 8000)
    },
  })
}
