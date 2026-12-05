/**
 * gal_preset_probe 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { text, clip } from '../lib/toolkit.js'

export function registerPresetProbe(ctx) {
  ctx.tools.register({
    name: 'gal_preset_probe',
    description:
      '诊断用：读取 Host 的 agent preset roster 与每个 preset 的注册状态（含激活失败的 broken 原文），以及本插件在 Loader 里的可见信息。排查「新会话里看不到 Gal 创作模式」时用。',
    parameters: {
      type: 'object',
      properties: {
        includeComposition: {
          type: 'boolean',
          description: '同时返回每个 preset 的插件清单（readDocument），默认 false。',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const service = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined
      if (!service) {
        return JSON.stringify({
          ok: false,
          reason: 'agentPresets 服务在当前上下文不可见',
          hint: '如果 preset 列表里连 standard / ptc 都没有，说明 registry 本身没挂载。',
        }, null, 2)
      }

      const payload = { ok: true, service: 'agentPresets' }
      try {
        const roster = await service.remoteExportList()
        payload.roster = roster
        payload.count = Array.isArray(roster?.presets) ? roster.presets.length : 0
        payload.ids = (roster?.presets ?? []).map((row) => row.id)
        payload.broken = (roster?.presets ?? [])
          .filter((row) => row.broken !== undefined)
          .map((row) => ({ id: row.id, broken: row.broken }))
      } catch (error) {
        payload.rosterError = `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`
        try {
          const plain = await service.list()
          payload.plainList = plain
          payload.ids = (plain ?? []).map((row) => row.id)
        } catch (inner) {
          payload.plainListError = `${inner?.name ?? 'Error'}: ${inner?.message ?? String(inner)}`
        }
      }

      if (args.includeComposition) {
        const documents = {}
        for (const id of payload.ids ?? []) {
          try {
            documents[id] = await service.readDocument(id)
          } catch (error) {
            documents[id] = `读取失败：${error?.message ?? String(error)}`
          }
        }
        payload.documents = documents
      }

      return clip(payload, 9000)
    },
  })
}
