/**
 * 用假的 window / React 跑一遍 client.js 的 factory 与 apply。
 * 不渲染 UI，只验证：脚本能执行、lazy factory 结构正确、slot 注册参数正确。
 *
 *   node test/client-shape.mjs
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const code = await readFile(join(here, '..', 'client.js'), 'utf8')

let failed = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failed += 1
}

const loads = []
const fakeWindow = { __ModuleLoader__: { load: (definition) => loads.push(definition) } }

const calls = []
const mockReact = {
  createElement: (...args) => ({ type: args[0], props: args[1], children: args.slice(2) }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  Fragment: 'fragment',
}
const mockRequire = (name) => {
  calls.push(name)
  if (name === 'react') return mockReact
  throw new Error(`unexpected require: ${name}`)
}

console.log('[1] 脚本执行')
try {
  // eslint-disable-next-line no-new-func
  const run = new Function('window', 'require', code)
  run(fakeWindow, mockRequire)
  check('脚本可执行', true)
} catch (error) {
  check('脚本可执行', false, error.message)
}

console.log('\n[2] lazy factory 结构')
check('调用了 __ModuleLoader__.load', loads.length === 1, String(loads.length))
const definition = loads[0] ?? {}
check('id 等于包名', definition.id === '@local/gal-story-bridge', String(definition.id))
check('factory 是函数', typeof definition.factory === 'function')

console.log('\n[3] factory 产物')
let product = null
try {
  product = definition.factory(mockRequire)
  check('factory 返回对象', product !== null && typeof product === 'object')
  check('声明 inject', Array.isArray(product.inject) && product.inject.includes('slots'), JSON.stringify(product.inject))
  check('apply 是函数', typeof product.apply === 'function')
  check('只 require 了 react', calls.length > 0 && calls.every((n) => n === 'react'), calls.join(',') || '(none)')
} catch (error) {
  check('factory 不抛错', false, error.message)
}

console.log('\n[4] slot 注册')
const registrations = []
const mockCtx = {
  get: () => undefined,
  slots: {
    inject: (name, callback) => {
      registrations.push({ phase: 'inject', name })
      return callback()
    },
    register: (options, component) => {
      registrations.push({ phase: 'register', options, component })
      return () => {}
    },
  },
}
try {
  product.apply(mockCtx)
  check('apply 不抛错', true)
} catch (error) {
  check('apply 不抛错', false, error.message)
}
const injected = registrations.find((r) => r.phase === 'inject')
const registered = registrations.find((r) => r.phase === 'register')
check('注入的是 settings.section', injected && injected.name === 'settings.section', injected && injected.name)
check('注册了条目', Boolean(registered))
if (registered) {
  const options = registered.options
  check('条目有 id', typeof options.id === 'string' && options.id.length > 0, options.id)
  check('条目有 order', typeof options.order === 'number', String(options.order))
  check('条目有 label', options.label === 'Gal 创作', String(options.label))
  check('条目 name 匹配 slot', options.name === 'settings.section', options.name)
  check('组件是函数', typeof registered.component === 'function')
}

console.log('\n[5] 组件可构造（不渲染）')
try {
  const element = mockReact.createElement(registered.component, { close: () => {} })
  check('组件能作为元素创建', element !== null && typeof element === 'object')
} catch (error) {
  check('组件能作为元素创建', false, error.message)
}

console.log('\n[6] 组件函数可执行（抓渲染期错误）')
try {
  const tree = registered.component({ close: () => {} })
  check('组件直接调用不抛错', tree !== null && typeof tree === 'object')
  const text = JSON.stringify(tree, (key, value) => (typeof value === 'function' ? '[fn]' : value))
  check('首屏是加载态文案', text.includes('读取配置中'), text.slice(0, 120))
  check('渲染了 style 节点', text.includes('style'))
} catch (error) {
  check('组件直接调用不抛错', false, error.message)
}

console.log('\n[7] 静态守卫')
check('inject 声明了 remote', /inject:\s*\[[^\]]*'remote'/u.test(code))
check('inject 声明了 remote.settings', /'remote\.settings'/u.test(code))
check('通过 ctx.remote.settings 访问', /ctx\.remote\.settings/u.test(code))
check('访问包在 try 里', /function settingsRemote\(\)\s*\{\s*try/u.test(code))

console.log(`\n${failed === 0 ? '全部通过' : `${failed} 项失败`}`)
process.exit(failed === 0 ? 0 : 1)
