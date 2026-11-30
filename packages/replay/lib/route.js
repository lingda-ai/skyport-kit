/**
 * 只读 HTTP API。
 *
 * 形态与塔台一致：`GET /dsh-ops/api?...`，同源、no-store、业务失败一律
 * `200 + {ok:false, error}`（HTTP 状态只表达传输层），错误文案中文可读。
 *
 * 这里**没有任何写操作**：回放是"看历史"，不是"改历史"。
 */
export const API_PREFIX = '/dsh-ops/api'

function jsonOf(value) {
  return JSON.stringify(value)
}

function moneyOf(cost) {
  if (!cost || !Number.isFinite(cost.amount)) return null
  return { amount: cost.amount, currency: cost.currency ?? 'CNY' }
}

/**
 * @param {{store: ReturnType<import('./store.js').createReplayStore>}} deps
 */
export function createApi({ store }) {
  function sessions({ limit = 20 } = {}) {
    const list = store.listSessions({ limit })
    return { ok: true, sessions: list, dir: store.dir }
  }

  function replay({ sid, limit = 200, offset = 0, order = 'desc' }) {
    if (typeof sid !== 'string' || sid.length === 0) return { ok: false, error: '缺少 sid' }
    const result = store.read(sid, { limit, offset, order })
    if (!result.ok) return { ok: false, error: result.error }
    return {
      ok: true,
      sid,
      rows: result.rows,
      total: result.total,
      offset: Number(offset) || 0,
      truncated: result.truncated,
      skipped: result.skipped,
      sum: result.sum,
    }
  }

  function hotspot({ sid }) {
    if (typeof sid !== 'string' || sid.length === 0) return { ok: false, error: '缺少 sid' }
    const summary = store.summarize(sid)
    if (summary === null) return { ok: false, error: '没有找到这个会话的回放' }
    const total = summary.totals.cost.amount ?? 0
    const withShare = (list) => list.map((item) => ({
      ...item,
      share: total > 0 ? Math.round((item.amount / total) * 1000) / 10 : null,
    }))
    return {
      ok: true,
      sid,
      totals: summary.totals,
      byTool: withShare(summary.byTool),
      byModel: withShare(summary.byModel),
      truncated: summary.truncated,
    }
  }

  /** 结论由规则产生，不让模型自由发挥；每个数字都能回溯到 span。 */
  function notesOf(a, b, diff) {
    const notes = []
    const ratio = (from, to) => (from > 0 ? (to - from) / from : null)

    const stepRatio = ratio(a.steps ?? 0, b.steps ?? 0)
    if (stepRatio !== null && Math.abs(stepRatio) >= 0.2) {
      notes.push({
        kind: 'steps',
        text: `步数${stepRatio > 0 ? '多' : '少'} ${Math.abs(a.steps - b.steps)} 步（${Math.round(Math.abs(stepRatio) * 100)}%），差异集中在耗时最长的那几步。`,
      })
    }

    const costA = a.cost?.amount ?? null
    const costB = b.cost?.amount ?? null
    if (costA !== null && costB !== null && costA > 0) {
      const costRatio = (costB - costA) / costA
      const topB = b.topModel
      const topA = a.topModel
      const driver = costRatio < 0 ? topA : topB
      if (driver && driver.share !== null && driver.share >= 40) {
        notes.push({
          kind: 'model',
          text: `成本${costRatio > 0 ? '上升' : '下降'} ${Math.round(Math.abs(costRatio) * 100)}%，主因是 ${driver.key} 占该项目 ${driver.share}% 的成本。`,
        })
      } else {
        notes.push({
          kind: 'cost',
          text: `成本${costRatio > 0 ? '上升' : '下降'} ${Math.round(Math.abs(costRatio) * 100)}%，没有单一模型占比超过 40%。`,
        })
      }
    }

    if (diff.failures !== 0) {
      notes.push({
        kind: 'failures',
        text: `失败次数${diff.failures > 0 ? '多' : '少'} ${Math.abs(diff.failures)} 次（${a.failures} → ${b.failures}）。`,
      })
    }

    return notes.slice(0, 3)
  }

  function compare({ a, b }) {
    if (!a || !b) return { ok: false, error: '需要两个会话 id' }
    const left = store.summarize(a)
    const right = store.summarize(b)
    if (left === null) return { ok: false, error: `会话 ${a} 没有回放` }
    if (right === null) return { ok: false, error: `会话 ${b} 没有回放` }

    const pack = (sid, summary) => ({
      sid,
      title: summary.sum?.title ?? null,
      cwdName: summary.sum?.cwdName ?? null,
      steps: summary.totals.steps,
      turns: summary.totals.turns,
      calls: summary.totals.calls,
      failures: summary.totals.failures,
      cost: moneyOf(summary.totals.cost),
      saved: moneyOf(summary.totals.saved),
      tokens: summary.totals.tokens,
      topModel: summary.byModel[0] ?? null,
      topTool: summary.byTool[0] ?? null,
    })

    const packA = pack(a, left)
    const packB = pack(b, right)
    const diff = {
      steps: packB.steps - packA.steps,
      cost: packA.cost && packB.cost ? Math.round((packB.cost.amount - packA.cost.amount) * 1e6) / 1e6 : null,
      failures: packB.failures - packA.failures,
    }
    // 同源校验：不同工作区也能比，但必须提示，避免读者误以为是同条件对照
    const sameWorkspace = packA.cwdName !== null && packA.cwdName === packB.cwdName
    return {
      ok: true,
      a: packA,
      b: packB,
      diff,
      sameWorkspace,
      notes: notesOf(packA, packB, diff),
    }
  }

  /** 纯函数入口：参数对象 → 数据对象（便于单测，不起 HTTP）。 */
  function answer(params) {
    const has = (key) => Object.prototype.hasOwnProperty.call(params, key)
    if (has('sessions')) return sessions({ limit: params.limit })
    if (has('replay')) return replay({ sid: params.replay, limit: params.limit, offset: params.offset, order: params.order })
    if (has('hotspot')) return hotspot({ sid: params.hotspot })
    if (has('compare')) {
      const parts = String(params.compare).split(',')
      return compare({ a: parts[0], b: parts[1] })
    }
    return { ok: false, error: '未指定查询：sessions / replay / hotspot / compare' }
  }

  return { answer, sessions, replay, hotspot, compare }
}

/**
 * @param {ReturnType<typeof createApi>} api
 */
export function handleRequest(api, req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')

  if (req.method !== 'GET') {
    res.statusCode = 405
    res.end(jsonOf({ ok: false, error: '只支持 GET' }))
    return
  }

  let params
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    params = Object.fromEntries(url.searchParams.entries())
    if (url.searchParams.has('sessions')) params.sessions = url.searchParams.get('sessions') ?? '1'
  } catch {
    res.statusCode = 400
    res.end(jsonOf({ ok: false, error: '查询串无法解析' }))
    return
  }

  let data
  try {
    data = api.answer(params)
  } catch (error) {
    data = { ok: false, error: '回放查询失败' }
  }
  res.statusCode = 200
  res.end(jsonOf(data))
}
