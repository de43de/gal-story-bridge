window.__ModuleLoader__.load({
  id: '@local/gal-story-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const VIEW = 'conversation.view'
    const VIEW_ID = 'gal-story-config'
    const NS = 'gal-story-bridge'

    /** 与 Host 侧 Config 一一对应；顺序即表单顺序 */
    /**
     * 与 Host 侧 Config 一一对应。
     * section 用于分组，同一 section 的字段连续渲染在一个小标题下。
     */
    const FIELDS = [
      { key: 'imageGenEnabled', section: '端点', label: '开启 AI 生图', type: 'boolean' },
      { key: 'imageApiBaseUrl', section: '端点', label: '生图端点基址', type: 'text', placeholder: '本地或远端都填这里，如 http://127.0.0.1:7860' },
      { key: 'imageApiKey', section: '端点', label: '生图 API 密钥', type: 'secret', placeholder: '留空则不修改' },
      { key: 'imageApiModel', section: '端点', label: '生图 API 模型', type: 'text', placeholder: '服务要求 model 字段时才需要' },
      { key: 'preferBackend', section: '端点', label: '默认后端', type: 'select', options: [['auto', '自动'], ['comfyui', 'ComfyUI 专用协议（旧）'], ['http', '通用 HTTP'], ['api', 'OpenAI 兼容（images/generations）']] },
      { key: 'timeoutMs', section: '端点', label: '单张出图超时（毫秒）', type: 'number' },

      { key: 'imageHttpMode', section: '通用 HTTP', label: '模式', type: 'select', options: [['once', 'once — 一次请求直接返回图'], ['poll', 'poll — 提交后轮询取结果']] },
      { key: 'imageHttpMethod', section: '通用 HTTP', label: '方法', type: 'select', options: [['POST', 'POST'], ['GET', 'GET'], ['PUT', 'PUT']] },
      { key: 'imageHttpPath', section: '通用 HTTP', label: '提交路径', type: 'text', placeholder: '/images/generations 或 /prompt' },
      { key: 'imageHttpHeaders', section: '通用 HTTP', label: '请求头（JSON）', type: 'text', placeholder: '{"Authorization":"Bearer {{key}}"}' },
      { key: 'imageHttpBody', section: '通用 HTTP', label: '请求体（JSON 模板）', type: 'text', placeholder: '{"prompt":"{{prompt}}","n":{{n}}}' },
      { key: 'imageHttpResponseType', section: '通用 HTTP', label: '响应类型', type: 'select', options: [['json', 'json — 按路径取图'], ['binary', 'binary — 响应体就是图']] },
      { key: 'imageHttpPick', section: '通用 HTTP', label: 'once 取图路径', type: 'text', placeholder: 'data[0].b64_json' },

      { key: 'imageHttpResponsePick', section: '轮询（poll）', label: '任务 id 路径', type: 'text', placeholder: 'prompt_id' },
      { key: 'imageHttpPollPath', section: '轮询（poll）', label: '轮询路径', type: 'text', placeholder: '/history/{{id}}' },
      { key: 'imageHttpPollInterval', section: '轮询（poll）', label: '轮询间隔（毫秒）', type: 'number' },
      { key: 'imageHttpImagePick', section: '轮询（poll）', label: '取图条目路径', type: 'text', placeholder: '{{id}}.outputs.*.images[0]' },
      { key: 'imageHttpImagePath', section: '轮询（poll）', label: '下载地址模板', type: 'text', placeholder: '/view?filename={{filename}}&subfolder={{subfolder}}&type={{type}}' },

      { key: 'comfyUrl', section: 'ComfyUI 专用（旧）', label: 'ComfyUI 地址', type: 'text', placeholder: 'http://127.0.0.1:8188' },
      { key: 'comfyTemplate', section: 'ComfyUI 专用（旧）', label: '工作流模板', type: 'select', options: [['sdxl', 'sdxl（832×1216，28 步）'], ['zimage', 'zimage（1024×1024，8 步）']] },
      { key: 'comfyCheckpoint', section: 'ComfyUI 专用（旧）', label: 'Checkpoint 文件名', type: 'text', placeholder: '留空则用模板默认' },
    ]

    const CSS = `
.gsv-page { box-sizing: border-box; height: 100%; overflow: auto; padding: 24px 28px 40px; }
.gsv-inner { display: flex; flex-direction: column; gap: 14px; max-width: 620px; }
.gsv-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.gsv-lede { margin: 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.gsv-section { margin: 10px 0 -4px; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1);
  font-size: 12px; font-weight: 600; letter-spacing: 0.02em; color: var(--dsw-alias-label-secondary); }
.gsv-row { display: flex; flex-direction: column; gap: 5px; }
.gsv-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.gsv-input { box-sizing: border-box; width: 100%; padding: 7px 10px; font: inherit; font-size: 13px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; }
.gsv-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.gsv-actions { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
.gsv-button { font: inherit; font-size: 13px; padding: 7px 16px; border-radius: 9px; cursor: pointer;
  border: 1px solid transparent; background: var(--dsw-alias-brand-primary); color: #fff; }
.gsv-button:disabled { opacity: 0.55; cursor: default; }
.gsv-button.ghost { background: transparent; border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
.gsv-status { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.gsv-status.error { color: var(--dsw-alias-state-error-primary); }
.gsv-status.ok { color: var(--dsw-alias-state-success-primary); }
.gsv-hint { margin: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.gsv-check-wrap { display: flex; align-items: center; gap: 8px; }
.gsv-check-row { display: inline-flex; align-items: center; gap: 6px; font-size: 12px;
  color: var(--dsw-alias-label-secondary); cursor: pointer; }
.gsv-check-row input { width: 15px; height: 15px; cursor: pointer; accent-color: var(--dsw-alias-brand-primary); }
`

    function unwrap(result) {
      return result && typeof result === 'object' && 'value' in result ? result.value : result
    }

    return {
      inject: ['slots', 'remote', 'remote.settings'],
      apply(ctx) {
        function settingsRemote() {
          try {
            const settings = ctx.remote && ctx.remote.settings
            return settings && typeof settings === 'object' ? settings : undefined
          } catch {
            return undefined
          }
        }

        function Panel(props) {
          // 会话用的是哪个 preset，只能从 sessions store 的投影读：
          //   useSessions(s => s.byId[sessionId].projectionValues.agentPreset)
          // SessionSnapshot（useSession）里没有 preset 字段——之前按 agentPreset / agent_preset
          // 去 useSession 里取，永远拿到 undefined，于是本会话被判成「不是 gal」，
          // 页签一直显示引导页。读不到能力时放行，免得宿主 hook 改名把页签锁死。
          const useSessions = props && typeof props.useSessions === 'function' ? props.useSessions : null
          const sessionId = props ? props.sessionId : undefined
          const preset = useSessions && sessionId !== undefined && sessionId !== null
            ? useSessions((state) => {
              const value = state?.byId?.[sessionId]?.projectionValues?.agentPreset
              return typeof value === 'string' ? value : undefined
            })
            : undefined
          const isGalMode = preset === undefined ? true : preset === 'gal'

          const [state, setState] = React.useState({ status: 'loading', value: {}, revision: undefined, error: null })
          const [draft, setDraft] = React.useState({})
          const [saving, setSaving] = React.useState(false)
          const [note, setNote] = React.useState(null)

          const load = React.useCallback(async () => {
            if (!isGalMode) return
            setState((s) => ({ ...s, status: 'loading', error: null }))
            try {
              const remote = settingsRemote()
              if (!remote || typeof remote.describe !== 'function') {
                setState({ status: 'error', value: {}, revision: undefined, error: 'remote.settings 不可用' })
                return
              }
              const payload = unwrap(await remote.describe())
              const list = Array.isArray(payload?.namespaces) ? payload.namespaces : []
              const hit = list.find((entry) => String(entry?.ns) === NS)
              if (!hit) {
                setState({ status: 'missing', value: {}, revision: undefined, error: null })
                return
              }
              const value = hit.value && typeof hit.value === 'object' ? hit.value : {}
              setState({ status: 'ready', value, revision: typeof hit.revision === 'number' ? hit.revision : undefined, error: null })
              const next = {}
              for (const field of FIELDS) {
                if (field.type === 'secret') continue
                if (value[field.key] === undefined || value[field.key] === null) continue
                next[field.key] = String(value[field.key])
              }
              setDraft(next)
            } catch (error) {
              setState({ status: 'error', value: {}, revision: undefined, error: String(error?.message ?? error) })
            }
            // 依赖 isGalMode：它从 false 变 true（会话中途换到 gal 预设）时必须重新读一次，
            // 否则 effect 因为 load 的引用没变而不重跑，页签会永远停在「读取配置中…」。
          }, [isGalMode])

          React.useEffect(() => { void load() }, [load])

          const save = async () => {
            setSaving(true)
            setNote(null)
            try {
              const remote = settingsRemote()
              if (!remote || typeof remote.update !== 'function') throw new Error('remote.settings 不可用')
              const patch = {}
              for (const field of FIELDS) {
                const raw = draft[field.key]
                if (raw === undefined || raw === null) continue
                const text = String(raw)
                const before = state.value[field.key]
                if (field.type !== 'secret' && before !== undefined && String(before) === text) continue
                if (field.type === 'number') {
                  const num = Number(text)
                  if (!Number.isFinite(num)) throw new Error(`${field.label} 不是合法数字`)
                  patch[field.key] = num
                  continue
                }
                // 布尔字段必须传真正的 true/false，字符串会被 schema 拒掉
                if (field.type === 'boolean') {
                  patch[field.key] = raw === true || text === 'true'
                  continue
                }
                if (field.type === 'secret' && text === '') continue
                patch[field.key] = text
              }
              if (Object.keys(patch).length === 0) {
                setNote({ kind: 'ok', text: '没有改动' })
                return
              }
              unwrap(await remote.update(NS, patch, state.revision))
              setNote({ kind: 'ok', text: `已保存 ${Object.keys(patch).length} 项` })
              await load()
            } catch (error) {
              setNote({ kind: 'error', text: `保存失败：${String(error?.message ?? error)}` })
            } finally {
              setSaving(false)
            }
          }

          const body = []

          if (!isGalMode) {
            return h('div', { className: 'gsv-page' },
              h('style', null, CSS),
              h('div', { className: 'gsv-inner' },
                h('h2', { className: 'gsv-title' }, 'Galgame 剧情桥'),
                h('p', { className: 'gsv-lede' },
                  '这个页签只在「Gal 创作」预设下可用。新建会话时在预设里选它，就能在这里配置生图后端。'),
                h('p', { className: 'gsv-hint' }, `当前预设：${preset === undefined ? '（读取不到）' : preset}`)))
          }

          if (state.status === 'loading') {
            body.push(h('p', { className: 'gsv-lede', key: 'l' }, '读取配置中…'))
          } else if (state.status === 'missing') {
            body.push(h('p', { className: 'gsv-lede', key: 'm' }, '没有找到本插件的配置项。确认插件已启用后点重新读取。'))
            body.push(h('div', { className: 'gsv-actions', key: 'ma' },
              h('button', { className: 'gsv-button ghost', onClick: () => void load() }, '重新读取')))
          } else if (state.status === 'error') {
            body.push(h('p', { className: 'gsv-status error', key: 'e' }, `读取失败：${state.error}`))
            body.push(h('div', { className: 'gsv-actions', key: 'ea' },
              h('button', { className: 'gsv-button ghost', onClick: () => void load() }, '重新读取')))
          } else {
            body.push(h('p', { className: 'gsv-lede', key: 'lede' },
              '生图后端与默认参数。改动直接写进当前 profile 的插件配置，优先级高于环境变量。'))
            let lastSection = null
            for (const field of FIELDS) {
              if (field.section && field.section !== lastSection) {
                lastSection = field.section
                body.push(h('h3', { className: 'gsv-section', key: `sec-${lastSection}` }, lastSection))
              }
              const current = draft[field.key] === undefined ? '' : draft[field.key]
              // 密钥类字段永远不回显原值，但至少要能看出「到底设过没有」
              const stored = state.value[field.key]
              const hasStoredSecret = stored !== undefined && stored !== null && String(stored) !== ''
              const placeholder = field.type === 'secret'
                ? (hasStoredSecret ? '已设置（留空则保持原值）' : '未设置')
                : field.placeholder
              const control = field.type === 'boolean'
                ? h('label', { className: 'gsv-check-row' },
                  h('input', {
                    type: 'checkbox',
                    checked: current === 'true' || current === true,
                    onChange: (event) => setDraft((d) => ({ ...d, [field.key]: event.target.checked })),
                  }),
                  h('span', null, current === 'true' || current === true ? '已开启' : '已关闭'))
                : field.type === 'select'
                  ? h('select', {
                    className: 'gsv-input',
                    value: current,
                    onChange: (event) => setDraft((d) => ({ ...d, [field.key]: event.target.value })),
                  }, field.options.map(([value, label]) => h('option', { key: value, value }, label)))
                  : h('input', {
                    className: 'gsv-input',
                    type: field.type === 'number' ? 'number' : (field.type === 'secret' ? 'password' : 'text'),
                    placeholder,
                    value: current,
                    onChange: (event) => setDraft((d) => ({ ...d, [field.key]: event.target.value })),
                  })
              body.push(h('div', { className: 'gsv-row', key: field.key },
                // 布尔字段的复选框自己就是 label，外面再套一层 label 会变成嵌套 label
                field.type === 'boolean' ? null : h('label', { className: 'gsv-label' }, field.label),
                field.type === 'boolean'
                  ? h('div', { className: 'gsv-check-wrap' },
                    control,
                    h('span', { className: 'gsv-label' }, field.label))
                  : control))
            }
            body.push(h('div', { className: 'gsv-actions', key: 'a' },
              h('button', { className: 'gsv-button', disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
              h('button', { className: 'gsv-button ghost', disabled: saving, onClick: () => void load() }, '重新读取'),
              note ? h('span', { className: `gsv-status ${note.kind}` }, note.text) : null))
          }

          return h('div', { className: 'gsv-page' },
            h('style', null, CSS),
            h('div', { className: 'gsv-inner' },
              h('h2', { className: 'gsv-title' }, 'Galgame 剧情桥'),
              body,
              h('p', { className: 'gsv-hint' }, `配置项：${NS}`)))
        }

        ctx.slots.inject(VIEW, () => ctx.slots.register({
          name: VIEW,
          id: VIEW_ID,
          order: 60,
          label: 'Gal 创作',
        }, Panel))
      },
    }
  },
})
