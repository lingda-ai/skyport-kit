/**
 * 回放存储：一会话一文件，追加写，热路径零 IO。
 *
 * 为什么按会话分文件，而不是像账本那样按天分片：
 *   回放**永远按会话查**。按天分片会让"看这一个会话"扫 30 个文件，
 *   而按会话分文件时，一次回放只碰一个文件。
 *
 * 为什么仍然入队 + 定时合并写：
 *   append() 在 session/event 热路径上。同步写盘会拖慢宿主的 post-commit 广播，
 *   这是账本已经踩过的坑（并留下了性能门禁）。这里沿用同一机制。
 *
 * 超限处理：
 *   单会话超过 maxSpans 后不再逐条记，改为"每 10 条合成一行"（op:'aggr'）；
 *   单文件超过 maxBytes 后封盘，只写一条截断标记。宁可概略，也不无限涨。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { safeFileName } from './redact.js'

export const REPLAY_SUBDIR = join('.dsh', 'ops', 'replay')

export function defaultReplayDir() {
  return join(homedir(), REPLAY_SUBDIR)
}

const FOLD_EVERY = 10

function emptyTotals() {
  return {
    cost: { amount: null, currency: null, knownEntries: 0, unknownEntries: 0 },
    saved: { amount: null, currency: null },
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    steps: 0,
    turns: 0,
    calls: 0,
    failures: 0,
    firstAt: null,
    lastAt: null,
  }
}

/**
 * @param {{dir?: string, maxSpans?: number, maxBytes?: number, flushMs?: number,
 *          retentionDays?: number, now?: () => number}} [options]
 */
export function createReplayStore(options = {}) {
  const dir = options.dir ?? defaultReplayDir()
  const maxSpans = Math.max(50, Number(options.maxSpans ?? 2000))
  const maxBytes = Math.max(64 * 1024, Number(options.maxBytes ?? 8 * 1024 * 1024))
  const flushMs = Math.max(50, Number(options.flushMs ?? 500))
  const retentionDays = Math.max(1, Number(options.retentionDays ?? 90))
  const now = options.now ?? Date.now

  const queues = new Map() // sid → string[]
  const counters = new Map() // sid → {spans, bytes, sealed, pending:{n,amount,currency,meas,at}}
  const dropped = { lines: 0, errors: 0 }

  function countersOf(sid) {
    let value = counters.get(sid)
    if (value === undefined) {
      value = { spans: 0, sealed: false, pending: null }
      counters.set(sid, value)
    }
    return value
  }

  function pathOf(sid) {
    return join(dir, `${safeFileName(sid)}.jsonl`)
  }

  function ensureDir() {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  }

  /** 热路径：只序列化 + push，不做任何 IO。 */
  function append(sid, rows) {
    if (typeof sid !== 'string' || !Array.isArray(rows) || rows.length === 0) return 0
    const c = countersOf(sid)
    if (c.sealed) return 0
    let queue = queues.get(sid)
    if (queue === undefined) {
      queue = []
      queues.set(sid, queue)
    }
    let accepted = 0
    for (const row of rows) {
      c.spans += 1
      if (c.spans <= maxSpans) {
        try {
          queue.push(JSON.stringify(row) + '\n')
          accepted += 1
        } catch {
          dropped.errors += 1
        }
        continue
      }
      // 超限：折叠。每满 10 条写一行汇总，保留"哪里变贵了"这一层信息。
      const pending = c.pending ?? { n: 0, amount: 0, currency: null, meas: new Map(), at: row.at }
      pending.n += 1
      pending.at = row.at ?? pending.at
      if (row.cost && Number.isFinite(row.cost.amount)) {
        pending.amount += row.cost.amount
        pending.currency = row.cost.currency ?? pending.currency
      }
      for (const m of row.meas ?? []) {
        pending.meas.set(m.unit, (pending.meas.get(m.unit) ?? 0) + m.value)
      }
      c.pending = pending
      if (pending.n >= FOLD_EVERY) {
        const fold = {
          v: 1,
          t: 'span',
          sid,
          at: pending.at,
          op: 'aggr',
          aggr: pending.n,
          cost: Number.isFinite(pending.amount) && pending.amount > 0
            ? { amount: Math.round(pending.amount * 1e6) / 1e6, currency: pending.currency ?? 'CNY' }
            : null,
          meas: [...pending.meas.entries()].map(([unit, value]) => ({ unit, value })),
          eid: `aggr:${sid}:${c.spans}`,
        }
        try {
          queue.push(JSON.stringify(fold) + '\n')
          accepted += 1
        } catch {
          dropped.errors += 1
        }
        c.pending = null
      }
    }
    if (queue.length > 20000) {
      const overflow = queue.length - 20000
      queue.splice(0, overflow)
      dropped.lines += overflow
    }
    return accepted
  }

  /** 会话结束：写一条 sum 行，作为列表页与"已收场"状态的唯一依据。 */
  function writeSum(sid, sum) {
    if (typeof sid !== 'string') return false
    try {
      ensureDir()
      queues.delete(sid)
      counters.delete(sid)
      appendFileSync(pathOf(sid), JSON.stringify({ ...sum, v: 1, t: 'sum', sid }) + '\n', 'utf8')
      return true
    } catch {
      dropped.errors += 1
      return false
    }
  }

  function flush() {
    if (queues.size === 0) return 0
    ensureDir()
    let written = 0
    for (const [sid, lines] of queues) {
      if (lines.length === 0) continue
      const c = countersOf(sid)
      const path = pathOf(sid)
      let size = 0
      try {
        size = existsSync(path) ? statSync(path).size : 0
      } catch {
        size = 0
      }
      if (size >= maxBytes) {
        c.sealed = true
        queues.delete(sid)
        try {
          appendFileSync(path, JSON.stringify({ v: 1, t: 'trunc', at: now(), reason: 'max-bytes' }) + '\n', 'utf8')
        } catch {}
        continue
      }
      try {
        appendFileSync(path, lines.join(''), 'utf8')
        written += lines.length
        lines.length = 0
      } catch {
        dropped.errors += 1
      }
    }
    return written
  }

  let timer = null
  if (flushMs > 0) {
    timer = setInterval(() => {
      try {
        flush()
      } catch {}
    }, flushMs)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function parseFile(path) {
    const text = readFileSync(path, 'utf8')
    const spans = []
    let sum = null
    let truncated = false
    let skipped = 0
    for (const line of text.split('\n')) {
      if (line.length === 0) continue
      let row
      try {
        row = JSON.parse(line)
      } catch {
        skipped += 1
        continue
      }
      if (row?.t === 'sum') sum = row
      else if (row?.t === 'trunc') truncated = true
      else if (row?.t === 'span') {
        spans.push(row)
        // 收场后又追加了 span，说明这个会话被重新打开过：
        // 旧的 sum 不再是"最终状态"，否则面板会把它当成已收场、金额读成旧值。
        sum = null
      }
    }
    return { spans, sum, truncated, skipped }
  }

  function read(sid, { limit = 200, offset = 0, order = 'desc' } = {}) {
    const path = pathOf(sid)
    if (!existsSync(path)) return { ok: false, error: '没有找到这个会话的回放', rows: [], total: 0 }
    let parsed
    try {
      parsed = parseFile(path)
    } catch (error) {
      return { ok: false, error: '回放文件读取失败', rows: [], total: 0 }
    }
    const all = parsed.spans.slice().sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    const ordered = order === 'asc' ? all : all.slice().reverse()
    const from = Math.max(0, Number(offset) || 0)
    const take = Math.max(1, Math.min(1000, Number(limit) || 200))
    return {
      ok: true,
      rows: ordered.slice(from, from + take),
      total: all.length,
      sum: parsed.sum,
      truncated: parsed.truncated,
      skipped: parsed.skipped,
    }
  }

  function summarize(sid) {
    const path = pathOf(sid)
    if (!existsSync(path)) return null
    let parsed
    try {
      parsed = parseFile(path)
    } catch {
      return null
    }
    const totals = emptyTotals()
    const turns = new Set()
    const steps = new Set()
    let amount = 0
    let saved = 0
    let currency = null
    const byTool = new Map()
    const byModel = new Map()

    for (const row of parsed.spans) {
      if (row.turn !== undefined) turns.add(row.turn)
      if (row.turn !== undefined && row.step !== undefined) steps.add(`${row.turn}:${row.step}`)
      if (row.at !== null && row.at !== undefined) {
        if (totals.firstAt === null || row.at < totals.firstAt) totals.firstAt = row.at
        if (totals.lastAt === null || row.at > totals.lastAt) totals.lastAt = row.at
      }
      const weight = row.aggr ?? 1
      if (row.op === 'model.call') totals.calls += weight
      if (row.op === 'tool.call') {
        totals.calls += weight
        if (row.ok === false) totals.failures += 1
      }
      for (const m of row.meas ?? []) {
        const key = m.unit === 'token.input' ? 'input'
          : m.unit === 'token.output' ? 'output'
            : m.unit === 'token.cache_read' ? 'cacheRead'
              : m.unit === 'token.cache_write' ? 'cacheWrite' : null
        if (key !== null) totals.tokens[key] += m.value
      }
      if (row.cost && Number.isFinite(row.cost.amount)) {
        amount += row.cost.amount
        currency = row.cost.currency ?? currency
        totals.cost.knownEntries += 1
      } else if (row.op === 'model.call') {
        totals.cost.unknownEntries += 1
      }
      if (Number.isFinite(row.saved)) saved += row.saved

      if (row.cost && Number.isFinite(row.cost.amount)) {
        const toolKey = row.op === 'tool.call' ? row.tool ?? '未归因' : null
        if (toolKey !== null) {
          byTool.set(toolKey, (byTool.get(toolKey) ?? 0))
        }
        if (row.op === 'model.call') {
          const driver = row.driver ?? '未归因'
          byTool.set(driver, (byTool.get(driver) ?? 0) + row.cost.amount)
          const model = row.model ?? '未知模型'
          const bucket = byModel.get(model) ?? { amount: 0, calls: 0 }
          bucket.amount += row.cost.amount
          bucket.calls += 1
          byModel.set(model, bucket)
        }
      }
    }

    totals.cost.amount = totals.cost.knownEntries > 0 ? Math.round(amount * 1e6) / 1e6 : null
    totals.cost.currency = currency
    totals.saved.amount = saved > 0 ? Math.round(saved * 1e6) / 1e6 : null
    totals.saved.currency = currency
    totals.turns = turns.size
    totals.steps = steps.size

    const toList = (map) => [...map.entries()]
      .map(([key, value]) => {
        const amountValue = typeof value === 'number' ? value : value.amount
        return { key, amount: Math.round(amountValue * 1e6) / 1e6, calls: typeof value === 'object' ? value.calls : null }
      })
      .filter((item) => item.amount > 0)
      .sort((a, b) => b.amount - a.amount)

    return {
      totals,
      byTool: toList(byTool),
      byModel: toList(byModel),
      sum: parsed.sum,
      truncated: parsed.truncated,
      skipped: parsed.skipped,
    }
  }

  function listSessions({ limit = 20 } = {}) {
    if (!existsSync(dir)) return []
    let names = []
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.jsonl'))
    } catch {
      return []
    }
    const files = names
      .map((name) => {
        const path = join(dir, name)
        try {
          const stat = statSync(path)
          return { path, mtime: stat.mtimeMs, size: stat.size }
        } catch {
          return null
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, Math.max(1, Math.min(200, Number(limit) || 20)))

    return files.map((file) => {
      // 只读文件尾巴：已收场的最后一行是 sum；未收场的用 mtime 兜底。
      let tail = ''
      try {
        const text = readFileSync(file.path, 'utf8')
        tail = text.slice(-8192)
      } catch {
        tail = ''
      }
      const lines = tail.split('\n').filter((line) => line.trim().length > 0)
      // 只有**最后一行**是 sum 才算收场；中间出现过 sum 但后面又有 span 的，是重新打开的会话。
      let sum = null
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const row = JSON.parse(lines[i])
          if (row?.t === 'sum') sum = row
          break
        } catch {}
      }
      const sid = (sum?.sid ?? file.path.split('/').pop().replace(/\.jsonl$/, ''))
      return {
        sid,
        title: sum?.title ?? null,
        cwdName: sum?.cwdName ?? null,
        lastAt: sum?.endedAt ?? file.mtime,
        startedAt: sum?.startedAt ?? null,
        closed: sum !== null,
        cost: sum?.cost ?? null,
        saved: sum?.saved ?? null,
        steps: sum?.steps ?? null,
        turns: sum?.turns ?? null,
        failures: sum?.failures ?? null,
        outcome: sum?.outcome ?? null,
        size: file.size,
      }
    })
  }

  function prune() {
    if (!existsSync(dir)) return 0
    const cutoff = now() - retentionDays * 24 * 60 * 60 * 1000
    let removed = 0
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      return 0
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue
      const path = join(dir, name)
      try {
        if (statSync(path).mtimeMs < cutoff) {
          rmSync(path, { force: true })
          removed += 1
        }
      } catch {}
    }
    return removed
  }

  function close() {
    try {
      flush()
    } catch {}
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  return {
    dir,
    append,
    writeSum,
    flush,
    read,
    summarize,
    listSessions,
    prune,
    close,
    stats: () => ({ dir, sessions: counters.size, dropped: { ...dropped }, maxSpans, maxBytes, retentionDays }),
  }
}
