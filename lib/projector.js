/**
 * 事件投影：session/event → 回放行（span）。
 *
 * 三条硬约束：
 *   1. **只投影结构**。工具名（白名单内）与模型名留下，参数/返回值/文本一律丢弃；
 *   2. **幂等**。同一个 (会话, 轮, 步, 动作) 只可能产出一条，重复到达直接丢；
 *   3. **失败即未知**。算不出的金额写 null + reason，绝不填 0。
 *
 * 真实事件形状是 {type, seq, time, data, surfaceOp}，载荷在 data 里；
 * 但类型声明写的是扁平形状。两种都认——账本曾因只认扁平形状而线上全空，
 * 这条教训在这里直接复用。
 */
import { createHash } from 'node:crypto'
import { baseName, redactText, safeCode, shortHash } from './redact.js'
import { normalizeUsage } from './rates.js'

/** DSH 内置工具名：留下真名，热点才有意义。自定义插件的工具名会被哈希。 */
export const DEFAULT_TOOL_WHITELIST = Object.freeze([
  'read_file', 'write_file', 'edit_file', 'list_files', 'glob', 'grep',
  'run_tests', 'run_command', 'bash', 'task', 'web_fetch', 'web_search',
  'ledger_query', 'ask_user_question', 'todo_write', 'think',
])

const MODEL_EVENTS = new Set(['assistant/message'])
const ATTEMPT_EVENTS = new Set(['assistant/attempt'])
const TOOL_CALL = 'tool/call'
const TOOL_RESULT = 'tool/result'
const COMPACTION_PREFIX = 'compaction/'

function payloadOf(event) {
  const data = event?.data
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) return data
  return event
}

function toInt(value) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}

/** 幂等键：与会话内唯一坐标绑定，重复上报自动折叠。 */
export function eventIdOf({ sid, turn, step, op, sub }) {
  const key = [sid ?? '', turn ?? '', step ?? '', op ?? '', sub ?? ''].join('|')
  return createHash('sha1').update(key).digest('hex').slice(0, 16)
}

/**
 * @param {{rates: ReturnType<import('./rates.js').loadRates>, toolWhitelist?: string[],
 *          now?: () => number, maxSeen?: number}} deps
 */
export function createProjector({ rates, toolWhitelist, now = () => Date.now(), maxSeen = 20000 }) {
  const whitelist = new Set(toolWhitelist ?? DEFAULT_TOOL_WHITELIST)
  /** sessionId → 会话级状态 */
  const state = new Map()

  function stateOf(sid) {
    let value = state.get(sid)
    if (value === undefined) {
      value = {
        title: null,
        cwdName: null,
        pending: new Map(), // callId → { turn, step, name, at }
        driverByStep: new Map(), // `${turn}:${step}` → 工具名
        seen: new Set(),
        firstAt: null,
        lastAt: null,
        deduped: 0,
        emitted: 0,
      }
      state.set(sid, value)
    }
    return value
  }

  /** 工具名：白名单内保留真名，否则哈希——私有工具名不该被外部看到。 */
  function toolLabel(name) {
    if (typeof name !== 'string' || name.length === 0) return null
    if (whitelist.has(name)) return name
    return `tool#${shortHash(name)}`
  }

  function makeRow(sid, op, fields) {
    const s = stateOf(sid)
    const at = Number.isFinite(fields.at) ? fields.at : now()
    const row = { v: 1, t: 'span', sid, at, op }
    if (fields.turn !== null && fields.turn !== undefined) row.turn = fields.turn
    if (fields.step !== null && fields.step !== undefined) row.step = fields.step
    for (const key of ['tool', 'model', 'driver', 'conf', 'meas', 'cost', 'costReason', 'saved', 'durMs', 'ok', 'errCode', 'aggr']) {
      if (fields[key] !== undefined) row[key] = fields[key]
    }
    row.eid = eventIdOf({ sid, turn: row.turn, step: row.step, op, sub: fields.sub ?? fields.tool ?? null })
    if (s.seen.has(row.eid)) {
      s.deduped += 1
      return null
    }
    if (s.seen.size > maxSeen) s.seen.clear() // 长会话：清空重来，宁可重复一条也不无限涨
    s.seen.add(row.eid)
    s.emitted += 1
    s.lastAt = at
    if (s.firstAt === null) s.firstAt = at
    return row
  }

  /**
   * 处理一条事件，返回本次新增的行（可能 0 条）。
   * 任何异常都由调用方兜住——这里不做 try/catch，避免掩盖逻辑错误（由测试暴露）。
   */
  function onEvent(sid, event, session) {
    if (typeof sid !== 'string' || sid.length === 0) return []
    const s = stateOf(sid)
    const type = event?.type
    if (typeof type !== 'string') return []

    // 标题与工作区名：先到先得，标题后来会被改写
    if (type === 'session/title') {
      const payload = payloadOf(event)
      const title = payload?.title
      if (typeof title === 'string' && title.length > 0) s.title = redactText(title, 80)
      return []
    }
    if (s.cwdName === null && typeof session?.header?.cwd === 'string') {
      s.cwdName = baseName(session.header.cwd)
    }
    if (s.title === null && typeof session?.title === 'string' && session.title.length > 0) {
      s.title = redactText(session.title, 80)
    }

    const payload = payloadOf(event)
    const turn = toInt(payload?.turn ?? event?.turn)
    const step = toInt(payload?.step ?? event?.step)
    const at = Number.isFinite(event?.time) ? Number(event.time) : now()

    if (MODEL_EVENTS.has(type)) return onModel(sid, s, payload, { turn, step, at })
    if (ATTEMPT_EVENTS.has(type)) return [] // 无 usage 的尝试不是计费调用，也不该占时间轴
    if (type === TOOL_CALL) return onToolCall(s, payload, { turn, step, at })
    if (type === TOOL_RESULT) return onToolResult(sid, s, payload, { turn, step, at })
    if (type.startsWith(COMPACTION_PREFIX)) {
      const row = makeRow(sid, 'compaction', { turn, step, at, cost: null })
      return row ? [row] : []
    }
    return []
  }

  function onModel(sid, s, payload, { turn, step, at }) {
    const normalized = normalizeUsage(payload?.usage ?? payload?.message?.usage)
    if (normalized === null || normalized.complete !== true) return []

    const source = payload?.message?.source
    const route = {
      provider: source?.provider ?? payload?.provider ?? null,
      model: source?.model ?? payload?.model ?? null,
    }
    const cost = rates.costOf(normalized, route)
    // 因果归因：本步请求由 **上一步** 的工具结果推动（与账本同一算法）
    const driver = turn !== null && step !== null && step > 0 ? s.driverByStep.get(`${turn}:${step - 1}`) ?? null : null

    const meas = []
    if (normalized.inputTokens > 0) meas.push({ unit: 'token.input', value: normalized.inputTokens })
    if (normalized.cacheReadTokens > 0) meas.push({ unit: 'token.cache_read', value: normalized.cacheReadTokens })
    if (normalized.cacheWriteTokens > 0) meas.push({ unit: 'token.cache_write', value: normalized.cacheWriteTokens })
    if (normalized.outputTokens > 0) meas.push({ unit: 'token.output', value: normalized.outputTokens })

    const row = makeRow(sid, 'model.call', {
      turn, step, at,
      model: route.model,
      driver,
      meas,
      cost: cost.kind === 'known' ? { amount: round6(cost.amount), currency: cost.currency } : null,
      costReason: cost.kind === 'known' ? null : cost.reason,
      saved: cost.kind === 'known' ? round6(rates.savedOf(normalized, route) ?? 0) : null,
    })
    return row ? [row] : []
  }

  function onToolCall(s, payload, { turn, step, at }) {
    const callId = payload?.callId ?? payload?.id ?? null
    if (callId === null) return []
    s.pending.set(String(callId), {
      turn, step, at,
      name: toolLabel(payload?.name ?? payload?.tool ?? null),
    })
    return []
  }

  function onToolResult(sid, s, payload, { turn, step, at }) {
    const callId = payload?.callId ?? payload?.id ?? null
    if (callId === null) return []
    const pending = s.pending.get(String(callId)) ?? null
    s.pending.delete(String(callId))

    const name = pending?.name ?? toolLabel(payload?.name ?? null)
    const startedAt = pending?.at ?? null
    const isError = payload?.isError === true || payload?.error !== undefined && payload?.error !== null
    const errCode = isError
      ? safeCode(payload?.error?.code ?? payload?.error?.type ?? payload?.code) ?? 'error'
      : null

    const rowTurn = pending?.turn ?? turn
    const rowStep = pending?.step ?? step
    if (name !== null && rowTurn !== null && rowStep !== null) {
      s.driverByStep.set(`${rowTurn}:${rowStep}`, name)
      if (s.driverByStep.size > 4000) s.driverByStep.clear()
    }

    const row = makeRow(sid, 'tool.call', {
      turn: rowTurn, step: rowStep, at: startedAt ?? at,
      tool: name,
      durMs: startedAt === null ? null : Math.max(0, at - startedAt),
      ok: isError ? false : true,
      errCode,
      cost: null,
    })
    return row ? [row] : []
  }

  function flushPending(sid) {
    const s = state.get(sid)
    if (!s || s.pending.size === 0) return []
    const rows = []
    for (const [callId, pending] of s.pending) {
      const row = makeRow(sid, 'tool.call', {
        turn: pending.turn, step: pending.step, at: pending.at,
        tool: pending.name, durMs: null, ok: null, cost: null,
      })
      if (row) rows.push(row)
    }
    s.pending.clear()
    return rows
  }

  function metaOf(sid) {
    const s = state.get(sid)
    if (!s) return null
    return {
      title: s.title,
      cwdName: s.cwdName,
      firstAt: s.firstAt,
      lastAt: s.lastAt,
      emitted: s.emitted,
      deduped: s.deduped,
    }
  }

  function forget(sid) {
    state.delete(sid)
  }

  return { onEvent, flushPending, metaOf, forget, toolLabel }
}

function round6(value) {
  return Math.round(Number(value) * 1e6) / 1e6
}
