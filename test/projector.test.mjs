import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjector, DEFAULT_TOOL_WHITELIST, eventIdOf } from '../lib/projector.js'
import { loadRates } from '../lib/rates.js'

const rates = loadRates({ pricingPath: null })

function made() {
  return createProjector({ rates, now: () => 1000 })
}

/** 真实形状：{type, time, data:{...}}（数据在 data 里） */
function ev(type, data, time = 1000) {
  return { type, seq: 1, time, data }
}

test('模型事件（data 载荷）算出四档金额', () => {
  const p = made()
  const rows = p.onEvent('s1', ev('assistant/message', {
    turn: 1, step: 1,
    message: { source: { provider: 'deepseek', model: 'deepseek-v4-flash' } },
    usage: { inputTokens: 1000000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  }))
  assert.equal(rows.length, 1)
  const row = rows[0]
  assert.equal(row.op, 'model.call')
  assert.equal(row.turn, 1)
  assert.equal(row.step, 1)
  assert.equal(row.model, 'deepseek-v4-flash')
  // 未缓存输入 1M tok × 1 元/M = 1 元
  assert.equal(row.cost.amount, 1)
  assert.equal(row.cost.currency, 'CNY')
  assert.equal(row.costReason, null)
})

test('扁平形状也认（两条真实契约都要兼容）', () => {
  const p = made()
  const rows = p.onEvent('s1', {
    type: 'assistant/message', turn: 2, step: 3, time: 1000,
    usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
    message: { source: { model: 'deepseek-v4-flash' } },
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].turn, 2)
  assert.ok(rows[0].cost.amount > 0)
})

test('未知模型 → cost 为 null 且给 reason，绝不填 0', () => {
  const p = made()
  const rows = p.onEvent('s1', ev('assistant/message', {
    turn: 1, step: 1,
    message: { source: { model: 'some-unknown-model' } },
    usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  }))
  assert.equal(rows[0].cost, null)
  assert.equal(rows[0].costReason, 'no-rate')
})

test('无 usage 的 assistant/attempt 不入账', () => {
  const p = made()
  assert.equal(p.onEvent('s1', ev('assistant/attempt', { turn: 1, step: 1 })).length, 0)
})

test('工具调用成对：结果到达才落一条，带耗时与成败', () => {
  const p = made()
  assert.equal(p.onEvent('s1', ev('tool/call', { turn: 1, step: 2, callId: 'c1', name: 'read_file', arguments: { p: '/a/b' } }, 1000)).length, 0)
  const rows = p.onEvent('s1', ev('tool/result', { turn: 1, step: 2, callId: 'c1', name: 'read_file', isError: false }, 1500))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].op, 'tool.call')
  assert.equal(rows[0].tool, 'read_file')
  assert.equal(rows[0].durMs, 500)
  assert.equal(rows[0].ok, true)
  assert.equal(rows[0].cost, null)
})

test('工具失败只留错误码，不留 message', () => {
  const p = made()
  p.onEvent('s1', ev('tool/call', { turn: 1, step: 2, callId: 'c2', name: 'run_tests' }, 1000))
  const rows = p.onEvent('s1', ev('tool/result', {
    turn: 1, step: 2, callId: 'c2',
    error: { code: 'E2E_TIMEOUT', message: 'failed at /home/user/secret/path.spec.ts' },
  }, 2000))
  assert.equal(rows[0].ok, false)
  assert.equal(rows[0].errCode, 'E2E_TIMEOUT')
  assert.equal(JSON.stringify(rows[0]).includes('/home/user/secret'), false)
})

test('私有工具名被哈希，白名单内保留真名', () => {
  const p = made()
  p.onEvent('s1', ev('tool/call', { turn: 1, step: 1, callId: 'a', name: 'read_file' }, 1000))
  const known = p.onEvent('s1', ev('tool/result', { turn: 1, step: 1, callId: 'a' }, 1100))
  assert.equal(known[0].tool, 'read_file')

  p.onEvent('s1', ev('tool/call', { turn: 1, step: 2, callId: 'b', name: 'bing_search_internal_v2' }, 1000))
  const hidden = p.onEvent('s1', ev('tool/result', { turn: 1, step: 2, callId: 'b' }, 1100))
  assert.match(hidden[0].tool, /^tool#[0-9a-f]{6}$/)
  assert.equal(hidden[0].tool.includes('bing'), false)
})

test('同一步重复到达被幂等折叠', () => {
  const p = made()
  const e = ev('assistant/message', {
    turn: 1, step: 1,
    message: { source: { model: 'deepseek-v4-flash' } },
    usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  })
  assert.equal(p.onEvent('s1', e).length, 1)
  assert.equal(p.onEvent('s1', e).length, 0)
  assert.equal(p.metaOf('s1').deduped, 1)
})

test('归因取上一步的工具结果（与账本同算法）', () => {
  const p = made()
  p.onEvent('s1', ev('tool/call', { turn: 1, step: 1, callId: 'x', name: 'grep' }, 1000))
  p.onEvent('s1', ev('tool/result', { turn: 1, step: 1, callId: 'x' }, 1100))
  const rows = p.onEvent('s1', ev('assistant/message', {
    turn: 1, step: 2,
    message: { source: { model: 'deepseek-v4-flash' } },
    usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  }, 1200))
  assert.equal(rows[0].driver, 'grep')
})

test('eid 与会话坐标绑定且稳定', () => {
  const a = eventIdOf({ sid: 's', turn: 1, step: 2, op: 'model.call' })
  const b = eventIdOf({ sid: 's', turn: 1, step: 2, op: 'model.call' })
  const c = eventIdOf({ sid: 's', turn: 1, step: 3, op: 'model.call' })
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.equal(a.length, 16)
})

test('默认白名单不含任何私有工具', () => {
  assert.ok(DEFAULT_TOOL_WHITELIST.includes('read_file'))
  assert.equal(DEFAULT_TOOL_WHITELIST.some((n) => n.includes('#')), false)
})
