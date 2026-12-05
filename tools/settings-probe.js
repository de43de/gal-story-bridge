/**
 * gal_settings_probe 工具。
 *
 * 从 index.js 拆出：注册与实现都在这个文件里，依赖按需 import；
 * 宿主相关的东西（解析后的配置、settings 注册状态、Config 定义）由 index.js 通过 shared 传进来。
 */
import { text, clip } from '../lib/toolkit.js'

export function registerSettingsProbe(ctx, shared) {
  const { settings, settingsStatus, Config } = shared
  ctx.tools.register({
    name: 'gal_settings_probe',
    description:
      '诊断用：从 Host 侧读 settings 服务实际登记了哪些配置项（namespace），确认本插件的 Config 是否在其中。排查「设置 → Gal 创作」页显示「没有找到配置项」时用。',
    parameters: {
      type: 'object',
      properties: {
        includeSchema: { type: 'boolean', description: '同时返回本插件那条的 schema 摘要，默认 false。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const service = ctx.settings
      if (!service) {
        return JSON.stringify({ ok: false, reason: 'settings 服务不可见（inject 未生效）' }, null, 2)
      }
      let descriptors = []
      try {
        descriptors = service.describe({ redactSecrets: true }) ?? []
      } catch (error) {
        return JSON.stringify({ ok: false, reason: `describe 失败：${error.message}` }, null, 2)
      }
      const rows = (Array.isArray(descriptors) ? descriptors : []).map((entry) => ({
        ns: String(entry?.ns ?? '?'),
        autoGenerate: entry?.autoGenerate,
        applies: entry?.applies,
        hasUser: entry?.user !== undefined,
        keys: entry?.value && typeof entry.value === 'object' ? Object.keys(entry.value) : [],
      }))
      const mine = rows.filter((row) => /gal-story-bridge/u.test(row.ns))
      const payload = {
        ok: true,
        registration: { ...settingsStatus },
        config: {
          defined: Boolean(Config),
          fields: (() => {
            if (!Config || typeof Config.toJSON !== 'function') return []
            try {
              const raw = Config.toJSON()
              const root = raw?.refs?.[raw?.uid]
              return Object.keys(root?.dict ?? {})
            } catch {
              return []
            }
          })(),
        },
        total: rows.length,
        allNamespaces: rows.map((row) => row.ns),
        mine,
        verdict: mine.length > 0 ? 'Host 侧已登记，client 应该能找到' : 'Host 侧没有本插件的配置项',
        hint: mine.length > 0
          ? undefined
          : 'settings.describe() 只列「注册了设置页策略」的实例。检查 apply 里的 settings.configure({ auto: true }) 是否真的执行了。',
      }
      if (args.includeSchema === true && mine.length > 0) {
        const hit = (Array.isArray(descriptors) ? descriptors : []).find((entry) => /gal-story-bridge/u.test(String(entry?.ns)))
        payload.schema = hit?.schema
        payload.value = hit?.value
      }
      return clip(payload, 8000)
    },
  })
}
