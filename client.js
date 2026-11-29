window.__ModuleLoader__.load({
  id: '@local/gal-story-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const SECTION = 'settings.section'
    const SECTION_ID = 'gal-story-bridge-config'
    const SECTION_ORDER = 62
    /** 我们的 Config 挂在 profile entry 上，ns 就是 entry id；按名字找，不硬编码前缀 */
    const NS_MATCH = /gal-story-bridge/u

    const FIELDS = [
      { key: 'comfyUrl', label: 'ComfyUI 地址', type: 'text', placeholder: 'http://127.0.0.1:8188' },
      { key: 'comfyTemplate', label: '工作流模板', type: 'select', options: [['sdxl', 'Illustrious-XL (SDXL)'], ['zimage', 'Z-Image-Turbo (GGUF)']] },
      { key: 'comfyCheckpoint', label: 'Checkpoint 文件名', type: 'text', placeholder: '留空则用模板默认' },
      { key: 'imageApiBaseUrl', label: '生图 API 基址', type: 'text', placeholder: 'https://api.openai.com/v1' },
      { key: 'imageApiKey', label: '生图 API 密钥', type: 'secret', placeholder: '留空则不修改' },
      { key: 'imageApiModel', label: '生图 API 模型', type: 'text', placeholder: 'gpt-image-1' },
      { key: 'preferBackend', label: '默认后端', type: 'select', options: [['auto', '自动（先试 ComfyUI）'], ['comfyui', '本地 ComfyUI'], ['api', '生图 API']] },
      { key: 'timeoutMs', label: '单张出图超时（毫秒）', type: 'number' },
    ]

    const CSS = `
.gsb-page { display: flex; flex-direction: column; gap: 14px; max-width: 640px; }
.gsb-lede { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; }
.gsb-row { display: flex; flex-direction: column; gap: 5px; }
.gsb-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.gsb-hint { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.gsb-input { box-sizing: border-box; width: 100%; padding: 7px 10px; font: inherit; font-size: 13px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; }
.gsb-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.gsb-actions { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
.gsb-button { font: inherit; font-size: 13px; padding: 7px 16px; border-radius: 9px; cursor: pointer;
  border: 1px solid transparent; background: var(--dsw-alias-brand-primary); color: #fff; }
.gsb-button:disabled { opacity: 0.55; cursor: default; }
.gsb-button.ghost { background: transparent; border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
.gsb-status { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.gsb-status.error { color: var(--dsw-alias-state-error-primary); }
.gsb-status.ok { color: var(--dsw-alias-state-success-primary); }
`

    /** describe() 的 Remote 结果可能包一层 { value }，两种都吃 */
    function unwrap(result) {
      return result && typeof result === 'object' && 'value' in result ? result.value : result
    }

    return {
      // 官方 client 插件的写法就是这个：remote 与 remote.settings 都要声明。
      // 少了它，访问 ctx.remote 会被 Cordis 的严格校验拦下。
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
        // 组件必须定义在 apply 内部：只有这里才拿得到 client context
        function useSettings() {
          const [state, setState] = React.useState({ status: 'loading', ns: null, value: null, revision: null, error: null, known: [] })

          const reload = React.useCallback(async () => {
            setState((current) => ({ ...current, status: 'loading', error: null }))
            try {
              const remote = settingsRemote()
              if (!remote || typeof remote.describe !== 'function') {
                setState({ status: 'error', ns: null, value: null, revision: null, error: 'remote.settings 不可用', known: [] })
                return
              }
              const payload = unwrap(await remote.describe())
              const list = Array.isArray(payload && payload.namespaces) ? payload.namespaces : []
              const known = list.map((entry) => (entry && entry.ns) || '?').slice(0, 24)
              const hit = list.find((entry) => NS_MATCH.test(String(entry && entry.ns)))
              if (!hit) {
                setState({ status: 'missing', ns: null, value: null, revision: null, error: null, known })
                return
              }
              setState({
                status: 'ready',
                ns: hit.ns,
                value: hit.value && typeof hit.value === 'object' ? hit.value : {},
                revision: typeof hit.revision === 'number' ? hit.revision : undefined,
                error: null,
                known,
              })
            } catch (error) {
              setState({ status: 'error', ns: null, value: null, revision: null, error: String((error && error.message) || error), known: [] })
            }
          }, [])

          return { state, reload }
        }

        function Page() {
          const { state, reload } = useSettings()
          const [draft, setDraft] = React.useState({})
          const [saving, setSaving] = React.useState(false)
          const [status, setStatus] = React.useState(null)

          React.useEffect(() => { void reload() }, [reload])
          React.useEffect(() => {
            if (state.status !== 'ready') return
            const next = {}
            for (const field of FIELDS) {
              if (field.type === 'secret') continue
              const raw = state.value[field.key]
              if (raw === undefined || raw === null) continue
              next[field.key] = String(raw)
            }
            setDraft(next)
          }, [state.status, state.ns])

          const save = async () => {
            setSaving(true)
            setStatus(null)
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
                if (field.type === 'secret' && text === '') continue
                patch[field.key] = text
              }
              if (Object.keys(patch).length === 0) {
                setStatus({ kind: 'ok', text: '没有改动' })
                return
              }
              unwrap(await remote.update(state.ns, patch, state.revision))
              setStatus({ kind: 'ok', text: `已保存 ${Object.keys(patch).length} 项` })
              await reload()
            } catch (error) {
              setStatus({ kind: 'error', text: `保存失败：${String((error && error.message) || error)}` })
            } finally {
              setSaving(false)
            }
          }

          const reset = () => { void reload(); setStatus(null) }
          const body = []

          if (state.status === 'loading') {
            body.push(h('p', { className: 'gsb-lede', key: 'loading' }, '读取配置中…'))
          } else if (state.status === 'missing') {
            body.push(h('p', { className: 'gsb-lede', key: 'missing' },
              '没有找到 Galgame 剧情桥的配置项。确认插件已启用，然后点重试。'))
            body.push(h('p', { className: 'gsb-hint', key: 'known' },
              `settings.describe() 当前返回的配置项：${(state.known ?? []).length > 0 ? state.known.join('、') : '(空)'}`))
            body.push(h('div', { className: 'gsb-actions', key: 'ma' },
              h('button', { className: 'gsb-button ghost', onClick: reset }, '重试')))
          } else if (state.status === 'error') {
            body.push(h('p', { className: 'gsb-status error', key: 'err' }, `读取失败：${state.error}`))
            body.push(h('div', { className: 'gsb-actions', key: 'ea' },
              h('button', { className: 'gsb-button ghost', onClick: reset }, '重试')))
          } else {
            body.push(h('p', { className: 'gsb-lede', key: 'lede' },
              '生图后端与默认参数。改动写进当前 profile 的插件配置；设置优先于环境变量。'))
            for (const field of FIELDS) {
              const current = draft[field.key] === undefined ? '' : draft[field.key]
              let control
              if (field.type === 'select') {
                control = h('select', {
                  className: 'gsb-input',
                  value: current,
                  onChange: (event) => setDraft((d) => ({ ...d, [field.key]: event.target.value })),
                }, field.options.map(([value, label]) => h('option', { key: value, value }, label)))
              } else {
                control = h('input', {
                  className: 'gsb-input',
                  type: field.type === 'number' ? 'number' : (field.type === 'secret' ? 'password' : 'text'),
                  placeholder: field.placeholder,
                  value: current,
                  onChange: (event) => setDraft((d) => ({ ...d, [field.key]: event.target.value })),
                })
              }
              body.push(h('div', { className: 'gsb-row', key: field.key },
                h('label', { className: 'gsb-label' }, field.label),
                control))
            }
            body.push(h('div', { className: 'gsb-actions', key: 'actions' },
              h('button', { className: 'gsb-button', disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
              h('button', { className: 'gsb-button ghost', disabled: saving, onClick: reset }, '重新读取'),
              status ? h('span', { className: `gsb-status ${status.kind}` }, status.text) : null))
            body.push(h('p', { className: 'gsb-hint', key: 'ns' }, `配置项：${state.ns}`))
          }

          return h('div', { className: 'gsb-page' }, h('style', null, CSS), body)
        }

        ctx.slots.inject(SECTION, () => ctx.slots.register({
          name: SECTION,
          id: SECTION_ID,
          order: SECTION_ORDER,
          label: 'Gal 创作',
        }, Page))
      },
    }
  },
})
