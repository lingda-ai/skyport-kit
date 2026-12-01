/**
 * 总览的职责边界：只拼装、不重算。
 * 所以测试的重点不是"数字算得对"，而是"数据缺失时是否诚实、跨模块判断是否成立"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { collectSummary } from '../lib/collect.js'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-11-29T12:00:00+08:00').getTime()

function fakeReplay(sessions) {
  return { listSessions: ({ limit = 20 } = {}) => sessions.slice(0, limit) }
}

function fakeQuota({ limit = 20, amount = 5, ratio = 0.25 } = {}) {
  return {
    snapshot: () => ({
      period: { kind: 'month', key: '2026-11' },
      total: { amount, calls: 12, unknown: 0 },
      saved: { amount: 0.4 },
      limit,
      ratio,
      remaining: limit === null ? null : limit - amount,
      forecast: { projected: 15, dailyRate: 0.5, daysLeft: 10 },
      currency: 'CNY',
    }),
    policy: () => ({ action: { atLimit: 'downgrade', downgradeModel: 'deepseek-v4-flash' }, thresholds: { warn: 0.8 } }),
    diagnostics: () => ({ warnings: [], downgrades: 0 }),
  }
}

function fakeVault(backups) {
  return {
    list: () => backups,
    diagnostics: () => ({ vaultDir: '/home/u/.dsh/ops/vault' }),
  }
}

const session = (overrides = {}) => ({
  sid: 's1', title: 'T', startedAt: now - 1000, lastAt: now - 500,
  cost: { amount: 0.0018, currency: 'CNY' }, saved: { amount: 0.0047 },
  steps: 1, closed: true, ...overrides,
})

test('三件套都在：结论包含花费、预算、备份三件事', () => {
  const summary = collectSummary({
    replay: fakeReplay([session(), session({ sid: 's2', startedAt: now - DAY * 2, cost: { amount: 10, currency: 'CNY' } })]),
    quota: fakeQuota({ amount: 5, ratio: 0.25 }),
    vault: fakeVault([{ id: '20261129-2230', createdAt: now, files: 47, bytes: 30_000 }]),
    now,
  })
  assert.equal(summary.modules.recorder.ok, true)
  assert.equal(summary.modules.recorder.todaySessions, 1, '只统计今天起的会话')
  assert.ok(Math.abs(summary.modules.recorder.todayAmount - 0.0018) < 1e-9)
  assert.match(summary.headline, /今天 1 个会话/)
  assert.match(summary.headline, /25%/)
  assert.match(summary.headline, /1 份备份/)
  assert.deepEqual(summary.tips, [])
})

test('一个都没装：结论直说，且给出「未安装」提醒而不是空白', () => {
  const summary = collectSummary({ now })
  assert.equal(summary.modules.recorder.ok, false)
  assert.equal(summary.modules.fuel.ok, false)
  assert.equal(summary.modules.hangar.ok, false)
  assert.match(summary.headline, /三件套都没装/)
  assert.equal(summary.tips.length, 1)
  assert.match(summary.tips[0].text, /黑匣子.*航油.*机库/)
})

test('预算越线：提醒升级为 high，并点明策略是否真的降级', () => {
  const summary = collectSummary({
    replay: fakeReplay([]),
    quota: fakeQuota({ limit: 10, amount: 12, ratio: 1.2 }),
    vault: fakeVault([]),
    now,
  })
  const high = summary.tips.find((tip) => tip.level === 'high')
  assert.ok(high, JSON.stringify(summary.tips))
  assert.match(high.text, /120%/)
  assert.match(high.text, /降级/)
})

test('预算未设置：明确说「不拦人」，而不是显示 0%', () => {
  const summary = collectSummary({
    quota: { snapshot: () => ({ period: { kind: 'month', key: 'k' }, total: { amount: 1, calls: 2, unknown: 0 }, saved: { amount: 0 }, limit: null, ratio: null, remaining: null, currency: 'CNY' }), policy: () => ({}), diagnostics: () => ({ warnings: [] }) },
    now,
  })
  assert.match(summary.headline, /预算未设置/)
  assert.ok(summary.tips.some((tip) => /还没设预算/.test(tip.text)))
})

test('机库为空 / 备份损坏都会各出一条可执行提醒', () => {
  const empty = collectSummary({ vault: fakeVault([]), now })
  assert.ok(empty.tips.some((tip) => /机库还是空的/.test(tip.text)))

  const broken = collectSummary({ vault: fakeVault([{ id: 'a', broken: true }, { id: 'b', createdAt: now, files: 2 }]), now })
  assert.ok(broken.tips.some((tip) => /1 份备份校验不通过/.test(tip.text)))
  assert.equal(broken.modules.hangar.count, 2)
  assert.equal(broken.modules.hangar.latest.id, 'b', '损坏的那份不当成最近一份')
})

test('金额未知的会话：计入 unknown，不摊进合计', () => {
  const summary = collectSummary({
    replay: fakeReplay([session({ cost: null }), session({ sid: 's2', cost: { amount: 0.01, currency: 'CNY' } })]),
    now,
  })
  assert.equal(summary.modules.recorder.unknownSessions, 1)
  assert.ok(Math.abs(summary.modules.recorder.todayAmount - 0.01) < 1e-9)
  assert.ok(summary.tips.some((tip) => /1 个会话的金额无法计算/.test(tip.text)))
})

test('服务抛错时降级为 error，而不是让整张面板 500', () => {
  const summary = collectSummary({
    replay: { listSessions: () => { throw new Error('disk gone') } },
    quota: { snapshot: () => { throw new Error('bad state') } },
    vault: { list: () => { throw new Error('nope') } },
    now,
  })
  assert.equal(summary.modules.recorder.reason, 'error')
  assert.equal(summary.modules.fuel.reason, 'error')
  assert.equal(summary.modules.hangar.reason, 'error')
  assert.match(summary.headline, /没装|壳/)
})

test('兼容黑匣子的真实服务键名：provide 出来的是 list 而不是 listSessions', () => {
  const summary = collectSummary({
    replay: { list: ({ limit = 20 } = {}) => [session()].slice(0, limit) },
    now,
  })
  assert.equal(summary.modules.recorder.ok, true, '0.1.0 就栽在这个键名上')
  assert.equal(summary.modules.recorder.todaySessions, 1)
})

test('未收场会话没有 sum 时，向黑匣子的 summarize 要金额（不自己算）', () => {
  const summary = collectSummary({
    replay: {
      list: () => [session({ closed: false, cost: null, sid: 'live-1' })],
      summarize: (sid) => (sid === 'live-1' ? { totals: { cost: { amount: 0.0021, currency: 'CNY' } } } : null),
    },
    now,
  })
  assert.equal(summary.modules.recorder.todayKnown, 1)
  assert.ok(Math.abs(summary.modules.recorder.todayAmount - 0.0021) < 1e-9)
  assert.match(summary.headline, /花了 ¥0\.0021/)
})

test('全部金额未知时不说"花了 ¥0"，直接说暂时未知', () => {
  const summary = collectSummary({
    replay: { list: () => [session({ cost: null }), session({ sid: 'b', cost: null })] },
    now,
  })
  assert.match(summary.headline, /金额暂时未知/)
  assert.ok(!/花了 ¥0(?!\.)/.test(summary.headline), summary.headline)
})

// 英文宿主上，服务端拼出来的整句若还是中文，面板就变成"英文标签 + 中文正文"。
// 这条门禁用中日韩字符范围卡住：英文模式下一个汉字都不许出现。
const CJK = /[\u4e00-\u9fff]/

test('英文模式：结论与提醒不含任何中文（否则就是混排）', () => {
  const summary = collectSummary({
    replay: fakeReplay([session(), session({ sid: 's2', cost: null, closed: false })]),
    quota: fakeQuota({ amount: 5, ratio: 0.25 }),
    vault: fakeVault([{ id: '20261129-2230', createdAt: now, files: 47, bytes: 30_000 }]),
    now,
    lang: 'en',
  })
  assert.doesNotMatch(summary.headline, CJK, 'headline 必须是英文')
  assert.match(summary.headline, /session/)
  for (const tip of summary.tips) {
    assert.doesNotMatch(tip.text, CJK, `提醒文案混进中文：${tip.text}`)
    assert.doesNotMatch(tip.action, CJK, `动作名混进中文：${tip.action}`)
  }
})

test('英文模式：未设预算 / 缺模块这类提醒也不许中文', () => {
  const summary = collectSummary({ quota: fakeQuota({ limit: null, amount: 0, ratio: 0 }), now, lang: 'en' })
  const all = summary.tips.map((t) => t.text + '|' + t.action).join(' ')
  assert.doesNotMatch(summary.headline, CJK)
  assert.doesNotMatch(all, CJK, all)
})

test('默认仍是中文：不传 lang 时结论用中文标点', () => {
  const summary = collectSummary({
    replay: fakeReplay([session()]),
    quota: fakeQuota(),
    vault: fakeVault([]),
    now,
  })
  assert.match(summary.headline, /。$/, '中文结论以句号收尾')
})
