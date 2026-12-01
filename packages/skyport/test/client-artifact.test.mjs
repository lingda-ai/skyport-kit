import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createApi, handleRequest } from '../lib/route.js'
import { collectSummary } from '../lib/collect.js'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

const fakeReact = {
  createElement: () => null,
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
}

function load() {
  let captured = null
  const win = { __ModuleLoader__: { load: (definition) => { captured = definition } } }
  new Function('window', 'require', source)(win, (name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected require: ' + name)
  })
  assert.ok(captured)
  return captured
}

test('一次 __ModuleLoader__.load，id 与包名一致', () => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n')
  assert.equal((code.match(/__ModuleLoader__\.load\(/g) || []).length, 1)
  assert.equal(load().id, '@lingda-ai/dsh-plugin-skyport')
})

test('没有 ESM 语法', () => {
  assert.deepEqual(source.split('\n').filter((line) => /^\s*(import|export)\s/.test(line)), [])
})

test('金额/百分比/进度色在窄栏里可读', () => {
  const { __test } = load().factory((name) => (name === 'react' ? fakeReact : null))
  assert.equal(__test.money(0.0018, 'CNY'), '¥0.0018')
  assert.equal(__test.money(12.47, 'CNY'), '¥12.47')
  assert.equal(__test.money(1234, 'CNY'), '¥1234')
  assert.equal(__test.money(undefined, 'CNY'), '—')
  assert.equal(__test.pct(0.8), '80%')
  assert.equal(__test.pct(0.045), '4.5%')
  assert.equal(__test.pct(null), '—')
  assert.equal(__test.fillOf(0.2), '#2f6feb')
  assert.equal(__test.fillOf(0.85), '#c98a12')
  assert.equal(__test.fillOf(1.2), '#b4453c')
})

test('两本字典键一致', () => {
  const { __test } = load().factory((name) => (name === 'react' ? fakeReact : null))
  assert.deepEqual(Object.keys(__test.DICT.zh).sort(), Object.keys(__test.DICT.en).sort())
  assert.equal(__test.DICT.zh.title, '空港')
  assert.equal(__test.DICT.en.title, 'Skyport')
})

function fakeCtx(localeId) {
  const calls = { register: [], inject: [], slots: [] }
  const ctx = {
    get: (name) => (name === 'sidebarRightTabs' ? { register: (definition) => { calls.register.push(definition); return () => {} } }
      : name === 'slots' ? {
        inject: (seat, factory) => {
          calls.inject.push(seat)
          assert.equal(typeof factory(), 'function')
          return () => {}
        },
        register: (options, component) => { calls.slots.push({ ...options, component }); return () => {} },
      }
      : name === 'locale' ? { getLocale: () => localeId } : null),
    effect: (fn) => fn(),
  }
  return { ctx, calls }
}

test('右栏 tab：priority=extension、guide 是数组', () => {
  const { ctx, calls } = fakeCtx('zh-CN')
  load().factory((name) => (name === 'react' ? fakeReact : null)).apply(ctx)
  assert.equal(calls.register.length, 1)
  assert.equal(calls.register[0].priority, 'extension')
  assert.ok(Array.isArray(calls.register[0].guide))
  assert.equal(calls.register[0].title(), '空港')
  assert.deepEqual(calls.inject.sort(), ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
})

test('HTTP 只读：summary 可读，POST 拒绝', () => {
  const api = createApi({ collect: (at, lang) => collectSummary({ now: at, lang }), now: () => 1 })
  const make = () => ({ out: null, writeHead() {}, end(text) { this.out = JSON.parse(text) } })

  const ok = make()
  handleRequest(api, { method: 'GET', url: '/dsh-skyport/api?summary=1' }, ok)
  assert.equal(ok.out.ok, true)
  assert.ok(Array.isArray(ok.out.tips))

  const post = make()
  handleRequest(api, { method: 'POST', url: '/dsh-skyport/api' }, post)
  assert.equal(post.out.ok, false)
})
