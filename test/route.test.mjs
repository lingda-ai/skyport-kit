import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReplayStore } from '../lib/store.js'
import { createApi } from '../lib/route.js'

function seeded() {
  const dir = mkdtempSync(join(tmpdir(), 'replay-api-'))
  const store = createReplayStore({ dir, flushMs: 0 })
  store.append('s1', [
    { v: 1, t: 'span', sid: 's1', at: 1000, op: 'model.call', turn: 1, step: 2, model: 'deepseek-v4-pro', driver: 'grep', cost: { amount: 0.03, currency: 'CNY' }, meas: [{ unit: 'token.input', value: 500 }], eid: 'e1' },
    { v: 1, t: 'span', sid: 's1', at: 1100, op: 'tool.call', turn: 1, step: 3, tool: 'run_tests', ok: false, errCode: 'E2E_TIMEOUT', cost: null, eid: 'e2' },
  ])
  store.flush()
  store.writeSum('s1', {
    at: 1200, title: '右侧栏插件整改', cwdName: 'dsh-plugin-tower', startedAt: 1000, endedAt: 1200,
    turns: 1, steps: 2, calls: 2, failures: 1,
    cost: { amount: 0.03, currency: 'CNY', knownEntries: 1, unknownEntries: 0 },
    saved: { amount: 1.5, currency: 'CNY' }, outcome: 'failed',
  })

  store.append('s2', [
    { v: 1, t: 'span', sid: 's2', at: 2000, op: 'model.call', turn: 1, step: 1, model: 'deepseek-v4-flash', cost: { amount: 0.01, currency: 'CNY' }, meas: [{ unit: 'token.input', value: 100 }], eid: 'e3' },
  ])
  store.flush()
  store.writeSum('s2', {
    at: 2100, title: '文档补全', cwdName: 'dsh-plugin-tower', startedAt: 2000, endedAt: 2100,
    turns: 1, steps: 1, calls: 1, failures: 0,
    cost: { amount: 0.01, currency: 'CNY', knownEntries: 1, unknownEntries: 0 },
    saved: { amount: 0.2, currency: 'CNY' }, outcome: 'completed',
  })
  return { store, api: createApi({ store }) }
}

test('sessions 列表按最近排序且带收场标记', () => {
  const { api } = seeded()
  const data = api.answer({ sessions: '1' })
  assert.equal(data.ok, true)
  assert.equal(data.sessions.length, 2)
  assert.equal(data.sessions.every((s) => s.closed), true)
})

test('replay 分页 + sum 回带', () => {
  const { api } = seeded()
  const data = api.answer({ replay: 's1', limit: '1' })
  assert.equal(data.ok, true)
  assert.equal(data.total, 2)
  assert.equal(data.rows.length, 1)
  assert.equal(data.sum.title, '右侧栏插件整改')
})

test('hotspot 给出占比，合计与明细自洽', () => {
  const { api } = seeded()
  const data = api.answer({ hotspot: 's1' })
  assert.equal(data.ok, true)
  assert.equal(data.totals.cost.amount, 0.03)
  assert.equal(data.byModel[0].key, 'deepseek-v4-pro')
  assert.equal(data.byModel[0].share, 100)
})

test('compare 输出差异与规则结论，且标注是否同工作区', () => {
  const { api } = seeded()
  const data = api.answer({ compare: 's1,s2' })
  assert.equal(data.ok, true)
  assert.equal(data.sameWorkspace, true)
  assert.equal(data.diff.failures, -1)
  assert.ok(data.notes.length > 0)
  assert.ok(data.notes.length <= 3)
  assert.ok(data.notes.every((n) => typeof n.text === 'string' && n.text.length > 0))
})

test('缺会话时给出可读错误，而不是空对象', () => {
  const { api } = seeded()
  const data = api.answer({ replay: 'missing' })
  assert.equal(data.ok, false)
  assert.ok(data.error.includes('没有找到'))
})

test('未知查询返回明确提示', () => {
  const { api } = seeded()
  const data = api.answer({})
  assert.equal(data.ok, false)
  assert.ok(data.error.includes('sessions'))
})
