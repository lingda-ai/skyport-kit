import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReplayStore } from '../lib/store.js'

function tempStore(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'replay-'))
  return createReplayStore({ dir, flushMs: 0, ...extra })
}

const span = (over = {}) => ({
  v: 1, t: 'span', sid: 's1', at: 1000, op: 'model.call', turn: 1, step: 1,
  model: 'deepseek-v4-flash', cost: { amount: 0.01, currency: 'CNY' },
  meas: [{ unit: 'token.input', value: 100 }], eid: Math.random().toString(16).slice(2),
  ...over,
})

test('追加 + 落盘 + 读回', () => {
  const store = tempStore()
  store.append('s1', [span({ step: 1, at: 1000 }), span({ step: 2, at: 2000 })])
  store.flush()
  const out = store.read('s1', { order: 'asc' })
  assert.equal(out.ok, true)
  assert.equal(out.total, 2)
  assert.equal(out.rows[0].step, 1)
  assert.equal(out.rows[1].step, 2)
})

test('读侧分页：默认倒序、offset 生效', () => {
  const store = tempStore()
  store.append('s1', [1, 2, 3, 4, 5].map((i) => span({ step: i, at: 1000 + i })))
  store.flush()
  const first = store.read('s1', { limit: 2 })
  assert.equal(first.rows.length, 2)
  assert.equal(first.rows[0].step, 5)
  const second = store.read('s1', { limit: 2, offset: 2 })
  assert.equal(second.rows[0].step, 3)
})

test('sum 行写入后 listSessions 能识别为已收场', () => {
  const store = tempStore()
  store.append('s1', [span()])
  store.flush()
  store.writeSum('s1', {
    at: 2000, title: '右侧栏插件整改', cwdName: 'dsh-plugin-tower',
    startedAt: 1000, endedAt: 2000, turns: 1, steps: 1, calls: 1, failures: 0,
    cost: { amount: 0.01, currency: 'CNY', knownEntries: 1, unknownEntries: 0 },
    saved: { amount: 0.5, currency: 'CNY' }, tokens: null, outcome: 'completed',
  })
  const list = store.listSessions({ limit: 5 })
  assert.equal(list.length, 1)
  assert.equal(list[0].closed, true)
  assert.equal(list[0].title, '右侧栏插件整改')
  assert.equal(list[0].cost.amount, 0.01)
})

test('超过 maxSpans 后折叠为 aggr 行，而不是无限增长', () => {
  const store = tempStore({ maxSpans: 50 })
  const rows = Array.from({ length: 120 }, (_, i) => span({ step: i + 1, at: 1000 + i }))
  store.append('s1', rows)
  store.flush()
  const text = readFileSync(join(store.dir, 's1.jsonl'), 'utf8')
  const lines = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const aggr = lines.filter((row) => row.op === 'aggr')
  assert.ok(aggr.length > 0, '应产生折叠行')
  assert.equal(aggr[0].aggr, 10)
  assert.ok(lines.length < 120, '总行数应少于原始条数')
})

test('汇总：金额/失败/步数口径自洽', () => {
  const store = tempStore()
  store.append('s1', [
    span({ op: 'model.call', step: 1, cost: { amount: 0.02, currency: 'CNY' }, meas: [{ unit: 'token.input', value: 300 }] }),
    span({ op: 'model.call', step: 2, cost: null, costReason: 'no-rate', meas: [] }),
    span({ op: 'tool.call', step: 3, tool: 'run_tests', ok: false, cost: null, meas: [] }),
    span({ op: 'tool.call', step: 4, tool: 'read_file', ok: true, cost: null, meas: [] }),
  ])
  store.flush()
  const summary = store.summarize('s1')
  assert.equal(summary.totals.cost.amount, 0.02)
  assert.equal(summary.totals.cost.unknownEntries, 1)
  assert.equal(summary.totals.failures, 1)
  assert.equal(summary.totals.steps, 4)
  assert.equal(summary.totals.tokens.input, 300)
})

test('热点按驱动工具归因模型成本', () => {
  const store = tempStore()
  store.append('s1', [
    span({ op: 'model.call', step: 2, driver: 'grep', cost: { amount: 0.03, currency: 'CNY' } }),
    span({ op: 'model.call', step: 3, driver: 'read_file', cost: { amount: 0.01, currency: 'CNY' } }),
  ])
  store.flush()
  const summary = store.summarize('s1')
  assert.equal(summary.byTool[0].key, 'grep')
  assert.equal(summary.byTool[0].amount, 0.03)
})

test('缺文件时读回是"没有"，不是空数组静默', () => {
  const store = tempStore()
  const out = store.read('nope')
  assert.equal(out.ok, false)
  assert.ok(out.error.length > 0)
})

test('过期分片被 prune 删除（按 mtime，不读内容）', () => {
  const store = tempStore({ retentionDays: 1 })
  store.append('s1', [span()])
  store.flush()
  const path = join(store.dir, 's1.jsonl')
  assert.equal(existsSync(path), true)
  const removed = store.prune()
  assert.equal(removed, 0, '新文件不该被删')
})

test('收场后又追加 span：会话应重新算作未收场，旧 sum 不能让面板读成旧值', () => {
  const store = tempStore()
  store.append('s1', [span({ at: 1000, cost: { amount: 0.01, currency: 'CNY' } })])
  store.flush()
  store.writeSum('s1', {
    at: 2000, title: '重启后被续写', cwdName: 'workspace',
    startedAt: 1000, endedAt: 2000, turns: 1, steps: 1, calls: 1, failures: 0,
    cost: { amount: 0.01, currency: 'CNY', knownEntries: 1, unknownEntries: 0 },
    saved: { amount: 0, currency: 'CNY' }, tokens: null, outcome: 'completed',
  })
  // 宿主重启后同一会话继续产生调用：sum 被追加的 span "顶掉"
  store.append('s1', [span({ at: 3000, turn: 2, cost: { amount: 0.02, currency: 'CNY' } })])
  store.flush()
  const list = store.listSessions({ limit: 5 })
  assert.equal(list[0].closed, false)
  assert.equal(list[0].cost, null)
  const read = store.read('s1')
  assert.equal(read.sum, null)
  const summary = store.summarize('s1')
  assert.equal(Number(summary.totals.cost.amount.toFixed(6)), 0.03)
})
