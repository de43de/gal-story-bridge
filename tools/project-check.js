/**
 * gal_project_check 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { validateProject, describeProject } from '../lib/project.js'
import { text, clip } from '../lib/toolkit.js'

export function registerProjectCheck(ctx) {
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
