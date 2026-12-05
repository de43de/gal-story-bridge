/**
 * gal_story_build 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { compileTree } from '../lib/tree.js'
import { createProject, addChapter, readCharacters } from '../lib/project.js'
import { renderPreview, renderStoryboard } from '../lib/preview.js'
import { text, clip, TREE_DOC } from '../lib/toolkit.js'

export function registerStoryBuild(ctx) {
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
        storyboard: {
          type: 'boolean',
          description: '返回分镜视图：一个 fragment 视为一个镜头，标注场景与出场角色。与 preview 二选一，同时给时 storyboard 优先。',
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

      const extra = args.storyboard === true
        ? { storyboard: renderStoryboard(compiled.fragments) }
        : args.preview === true
          ? { preview: renderPreview(compiled.fragments) }
          : {}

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
}
