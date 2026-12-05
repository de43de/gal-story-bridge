/**
 * gal_chapter_finalize 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { compileTree } from '../lib/tree.js'
import { createProject, addChapter, validateProject, readCharacters } from '../lib/project.js'
import { renderPreview, renderStoryboard } from '../lib/preview.js'
import { readDraft, draftStats, draftToTree, clearDraft, draftPath } from '../lib/draft.js'
import { text, clip } from '../lib/toolkit.js'

export function registerChapterFinalize(ctx) {
  ctx.tools.register({
    name: 'gal_chapter_finalize',
    description:
      '把章节草稿编译成 LetsGal 工程里的一章：读草稿 → 编译 → 写盘 → 校验 → 返回剧本摘要。'
      + '不给 tree 时按草稿的线性顺序成章（没有分支）；要分支就在 tree 里显式写。',
    parameters: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '工程目录绝对路径。' },
        chapterName: { type: 'string', description: '章名，与草稿槽名一致。' },
        tree: { type: 'object', description: '可选。给了就用它成章（可含 choice/ops/when），忽略草稿的线性顺序。' },
        treeFile: { type: 'string', description: '可选。剧情树 JSON 路径，与 tree 二选一。' },
        mode: { type: 'string', enum: ['new', 'addChapter'], description: 'new 新建工程（默认）；addChapter 往已有工程追加。' },
        overwrite: { type: 'boolean', description: 'mode:"new" 且目录已有工程时是否覆盖。' },
        consumeDraft: { type: 'boolean', description: '成章成功后删除草稿，默认 false（便于重跑）。' },
        preview: { type: 'boolean', description: '返回剧本摘要，默认 true。' },
        storyboard: { type: 'boolean', description: '返回分镜视图（镜头号 / 场景 / 出场角色），默认 false。与 preview 同时给时 storyboard 优先。' },
      },
      required: ['projectDir', 'chapterName'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const loaded = await readDraft(args.projectDir, args.chapterName)
      const draft = loaded.draft

      let tree = args.tree
      if (!tree && typeof args.treeFile === 'string' && args.treeFile.trim()) {
        try {
          tree = JSON.parse(await readFile(resolve(args.treeFile.trim()), 'utf8'))
        } catch (error) {
          return `读取剧情树文件失败：${error.message}`
        }
      }
      const linearOnly = !tree || !Array.isArray(tree.nodes)
      if (linearOnly) {
        if (draft.turns.length === 0) {
          return `草稿是空的（${draftPath(args.projectDir, args.chapterName)}），先用 gal_draft_append 攒素材，或直接给 tree。`
        }
        tree = draftToTree(draft)
      }

      // compileTree 只认 [{ name }]：字符串会被当成没声明，导致角色重复补建
      const rawCharacters = Array.isArray(tree.characters) && tree.characters.length > 0
        ? tree.characters
        : (draft.meta.characters ?? [])
      const characters = rawCharacters
        .map((item) => (typeof item === 'string' ? { name: item.trim() } : item))
        .filter((item) => item && typeof item.name === 'string' && item.name.trim() !== '')

      const mode = args.mode === 'addChapter' ? 'addChapter' : 'new'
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
        return `剧情树编译失败：${error.message}`
      }
      if (compiled.fragments.every((fragment) => fragment.blocks.length === 0)) {
        return '编译后没有任何 block，检查草稿内容或 tree。'
      }

      let result
      try {
        if (mode === 'addChapter') {
          result = await addChapter({
            projectDir: args.projectDir,
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
          })
        } else {
          result = await createProject({
            projectDir: args.projectDir,
            projectName: args.chapterName,
            description: draft.meta.note || '',
            chapterName: args.chapterName,
            fragments: compiled.fragments,
            characters: compiled.characters,
            overwrite: args.overwrite === true,
          })
        }
      } catch (error) {
        return `写入工程失败：${error.message}`
      }

      const report = await validateProject(args.projectDir)
      let consumed = false
      if (report.ok && args.consumeDraft === true) {
        consumed = await clearDraft(args.projectDir, args.chapterName)
      }

      return clip({
        mode,
        linearOnly,
        draftStatus: loaded.status,
        draftStats: draftStats(draft),
        projectDir: result.projectDir,
        chapterFile: result.chapterFile,
        chapterId: result.chapterId,
        stats: compiled.stats,
        fragments: compiled.fragments.map((f) => ({ name: f.name, blocks: f.blocks.length })),
        checklist: { ok: report.ok, issues: report.issues },
        draftConsumed: consumed,
        warnings: compiled.warnings.length > 0 ? compiled.warnings : undefined,
        storyboard: args.storyboard === true ? renderStoryboard(compiled.fragments) : undefined,
        preview: args.storyboard === true || args.preview === false ? undefined : renderPreview(compiled.fragments),
        next: '在 LetsGal Studio 里用「打开工程」指向该目录。',
      }, 6000)
    },
  })
}
