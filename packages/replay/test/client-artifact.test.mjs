/**
 * 客户端产物门禁：classic script 不能有 import/export，
 * 只能有一次 __ModuleLoader__.load()，且纯函数真的能跑。
 *
 * 这条门禁的意义：宿主把 client.js 原样拼进一个 script，
 * 一旦混进 import，整个面板在所有用户那里同时白屏。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

const fakeReact = {
  createElement: () => null,
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}

// 语言判定的最后一级兜底要在"什么都没有"的环境里测：Node 自带 navigator
function withNoLanguageEnv(fn) {
  const hadDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const hadNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  try {
    Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true, writable: true })
    Object.defineProperty(globalThis, 'navigator', { value: undefined, configurable: true, writable: true })
    return fn()
  } finally {
    if (hadDoc) Object.defineProperty(globalThis, 'document', hadDoc)
    else delete globalThis.document
    if (hadNav) Object.defineProperty(globalThis, 'navigator', hadNav)
    else delete globalThis.navigator
  }
}

function load() {
  let captured = null
  const win = { __ModuleLoader__: { load: (definition) => { captured = definition } } }
  const requireShim = (name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected require: ' + name)
  }
  // eslint-disable-next-line no-new-func
  const run = new Function('window', 'require', source)
  run(win, requireShim)
  assert.ok(captured, '__ModuleLoader__.load 必须被调用一次')
  return captured
}

test('只有一个 __ModuleLoader__.load，且 id 与包名一致', () => {
  // 注释里会提到这个调用，必须先把注释剥掉，否则等于在数文档
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
    .filter((line) => !/^\s*\/\//.test(line)).join('\n')
  const calls = code.match(/__ModuleLoader__\.load\(/g) || []
  assert.equal(calls.length, 1)
  const definition = load()
  assert.equal(definition.id, '@lingda-ai/dsh-plugin-replay')
})

test('没有 ESM 语法（宿主要原样拼接）', () => {
  const lines = source.split('\n')
  const offenders = lines.filter((line) => /^\s*(import|export)\s/.test(line))
  assert.deepEqual(offenders, [])
})

test('工厂返回注入声明与 apply', () => {
  const definition = load()
  const plugin = definition.factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error(name)
  })
  assert.deepEqual(plugin.inject, ['sidebarRightTabs'])
  assert.equal(typeof plugin.apply, 'function')
})

test('金额/时长/坐标格式化在窄栏下可读', () => {
  const definition = load()
  const { __test } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  assert.equal(__test.money({ amount: 0.0126, currency: 'CNY' }), '¥0.0126')
  assert.equal(__test.money({ amount: 1.6538, currency: 'CNY' }), '¥1.65')
  assert.equal(__test.money(null), null)
  assert.equal(__test.duration(1820), '1.8s')
  assert.equal(__test.duration(60000), '1m')
  assert.equal(__test.coordsOf({ turn: 16, step: 14 }), 'T16·S14')
  assert.equal(__test.coordsOf({}), null)
})

test('令牌数按 k/M 缩写，不溢出', () => {
  const definition = load()
  const { __test } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  assert.equal(__test.tokens(1680000), '1.68M')
  assert.equal(__test.tokens(9214), '9.2k')
  assert.equal(__test.tokens(0), null)
})

test('会话 id 来自 props 的多个可能位置', () => {
  const definition = load()
  const { __test } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  assert.equal(__test.pickSessionId({ session: { id: 'a' } }), 'a')
  assert.equal(__test.pickSessionId({ sessionId: 'b' }), 'b')
  assert.equal(__test.pickSessionId({}), null)
})

// ── 右栏契约 ──────────────────────────────────────────────────────────
// 这一组是 0.1.1 最该有却没有的东西：面板"登记了"和"挂上了"是两件事。
// 只 register 不 inject，等于提供了组件却没有座位——线上表现就是 tab 在、点开空白。

function fakeCtx(localeId) {
  const calls = { register: [], inject: [] }
  const tabs = {
    register: (definition) => {
      calls.register.push(definition)
      return () => {}
    },
  }
  const slots = {
    inject: (name, factory) => {
      calls.inject.push(name)
      // 宿主行为：注入后才调用 factory 拿组件并登记座位
      const component = factory()
      assert.equal(typeof component, 'function', `座位 ${name} 必须拿到组件`)
      return () => {}
    },
    register: () => () => {},
  }
  const ctx = {
    get: (name) => (name === 'sidebarRightTabs' ? tabs : name === 'slots' ? slots
      : name === 'locale' ? { getLocale: () => localeId } : null),
    effect: (fn) => fn() && undefined,
  }
  return { ctx, calls }
}

test('tab 登记字段与宿主约定一致（priority/keepMounted/guide 数组）', () => {
  const definition = load()
  const { apply, __test } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  const { ctx, calls } = fakeCtx('zh-CN')
  apply(ctx)
  assert.equal(calls.register.length, 1)
  const definition0 = calls.register[0]
  assert.equal(definition0.kind, 'replay.blackbox')
  assert.equal(definition0.priority, 'extension')
  assert.equal(definition0.keepMounted, false)
  assert.ok(Array.isArray(definition0.guide), 'guide 必须是数组（对象会被宿主忽略）')
  assert.equal(definition0.guide[0].id, 'replay.open')
  assert.equal(typeof definition0.guide[0].title, 'function')
  assert.equal(definition0.title(), __test.DICT.zh.title)
})

test('正文与标题两个 seat 都走 inject，key 与 tab id 一致', () => {
  const definition = load()
  const { apply } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  const { ctx, calls } = fakeCtx('zh-CN')
  apply(ctx)
  assert.deepEqual(calls.inject, ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
})

test('没有宿主服务时 apply 不抛（降级而不是崩）', () => {
  const definition = load()
  const { apply } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  assert.doesNotThrow(() => apply({}))
  assert.doesNotThrow(() => apply({ get: () => null }))
  // 只有 tabs 没有 slots：允许（只剩 tab 标题），仍不应抛
  assert.doesNotThrow(() => apply({ get: (name) => (name === 'sidebarRightTabs' ? { register: () => () => {} } : null) }))
})

test('语言跟随宿主：ctx.locale 快照优先，判不出来才兜底中文', () => {
  const definition = load()
  const { __test } = definition.factory((name) => (name === 'react' ? fakeReact : null))
  const snap = (id) => ({ get: () => ({ getSnapshot: () => ({ active: id, locales: [] }) }) })
  assert.equal(__test.detectLocale(snap('en-US')), 'en', '宿主英文 → 整个面板英文，不再中英混排')
  assert.equal(__test.detectLocale(snap('zh-CN')), 'zh', '宿主中文 → 面板中文')
  assert.equal(__test.detectLocale({ get: () => ({ getLocale: () => 'zh-CN' }) }), 'zh', '兼容只暴露 getLocale 的实现')
  assert.equal(__test.pickLocale('ja-JP'), 'en', '只认 zh/en 两本字典，其它语种回落英文')
  assert.equal(withNoLanguageEnv(() => __test.detectLocale({})), 'zh', '宿主/文档/浏览器都判不出来时才兜底中文')
  assert.equal(__test.DICT.en.title, 'Black Box')
  assert.deepEqual(Object.keys(__test.DICT.zh).sort(), Object.keys(__test.DICT.en).sort())
})

test('包声明了右栏模块依赖，否则 client 不会被挂载', () => {
  const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-sidebar-right'])
  assert.equal(pkg.dsh.client.platform, 'web')
})
