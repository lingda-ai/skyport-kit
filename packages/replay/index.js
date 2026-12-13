/**
 * @lingda-ai/dsh-plugin-replay —— Host 半。
 *
 * 职责三件，都很窄：
 *   1. 订阅 `session/event`，把事件投影成回放行（span），入队后合并写盘；
 *   2. 会话结束写一条 sum 行（列表页与"已收场"的唯一依据）；
 *   3. 提供只读 `GET /dsh-ops/api`（sessions / replay / hotspot / compare）。
 *
 * 硬约束（沿用账本与塔台用事故换来的三条）：
 *   - 采集只订阅，不 emit、不修改事件；
 *   - 热路径零 IO，任何异常都吞掉并计数，绝不让宿主的主流程失败；
 *   - 缺服务就降级（没有 webServer 就不注册路由），不半死不活。
 */
import { createReplayStore, defaultReplayDir } from './lib/store.js'
import { createProjector } from './lib/projector.js'
import { loadRates, defaultPricingPath } from './lib/rates.js'
import { rejectUntrusted } from './lib/admission.js'
import { createApi, handleRequest, API_PREFIX } from './lib/route.js'

export const name = '@lingda-ai/dsh-plugin-replay'

/**
 * 不强制依赖任何服务。
 *
 * 这一点与塔台不同：塔台没有 webServer 就完全没用，所以它 inject 了。
 * 黑匣子的**核心是记录**，面板只是读法。没有 webServer 时它仍然应该安静地记账
 * （比如 acp / 纯终端 profile），否则"没装 web 前端"会变成"什么都没记"。
 * 路由能力在 apply 里按存在性注册。
 */
export const inject = []

const SERVICE_KEY = 'replay'

export function apply(ctx, config = {}) {
  let connection = null
  const store = createReplayStore({
    dir: config.dir ?? defaultReplayDir(),
    maxSpans: config.maxSpans,
    maxBytes: config.maxBytes,
    flushMs: config.flushMs,
    retentionDays: config.retentionDays,
  })
  const rates = loadRates({ pricingPath: config.pricingPath ?? defaultPricingPath() })
  const projector = createProjector({ rates, toolWhitelist: config.toolWhitelist })
  const api = createApi({ store })

  // 启动即清理过期分片：按文件名与 mtime，不读内容。
  try {
    store.prune()
  } catch {}

  /** 会话结束：把未完成的工具调用补成"结果未知"，再写 sum。 */
  function closeSession(session) {
    const sid = session?.id
    if (typeof sid !== 'string' || sid.length === 0) return
    try {
      const tail = projector.flushPending(sid)
      if (tail.length > 0) store.append(sid, tail)
      const meta = projector.metaOf(sid) ?? {}
      const summary = store.summarize(sid)
      const totals = summary?.totals ?? null
      const startedAt = meta.firstAt ?? totals?.firstAt ?? null
      const endedAt = meta.lastAt ?? totals?.lastAt ?? Date.now()
      const sum = {
        at: endedAt,
        title: meta.title ?? null,
        cwdName: meta.cwdName ?? null,
        startedAt,
        endedAt,
        turns: totals?.turns ?? 0,
        steps: totals?.steps ?? 0,
        calls: totals?.calls ?? 0,
        failures: totals?.failures ?? 0,
        cost: totals?.cost ?? { amount: null, currency: null, knownEntries: 0, unknownEntries: 0 },
        saved: totals?.saved ?? { amount: null, currency: null },
        tokens: totals?.tokens ?? null,
        topDrivers: summary?.byTool?.slice(0, 5) ?? [],
        outcome: totals && totals.failures > 0 ? 'failed' : 'completed',
        eventsSeen: meta.emitted ?? 0,
        eventsDeduped: meta.deduped ?? 0,
        truncated: summary?.truncated === true,
        redact: 'v1',
      }
      store.writeSum(sid, sum)
    } catch {
      /* 收口失败不影响别的会话 */
    } finally {
      projector.forget(sid)
    }
  }

  try {
    ctx.on('session/event', (session, event) => {
      try {
        const sid = session?.id ?? session?.sessionId
        const rows = projector.onEvent(sid, event, session)
        if (rows.length > 0) store.append(sid, rows)
      } catch {
        /* 单条事件解析失败：跳过，不影响后续 */
      }
    })
  } catch {
    /* 老宿主没有该事件：面板仍可看历史文件，只是不再新增 */
  }

  try {
    ctx.on('session/disposed', (session) => closeSession(session))
  } catch {}

  const route = {
    kind: 'prefix',
    path: API_PREFIX,
    handler: (req, res) => {
      if (rejectUntrusted(req, res, connection)) return
      return handleRequest(api, req, res)
    },
  }

  const cleanup = () => {
    try {
      store.close()
    } catch {}
  }

  /**
   * 路由：webServer 是"晚到"服务。
   *
   * 0.1.2 的教训：apply 里直接 ctx.get('webServer') 拿到的是 null——插件先于
   * webserver 装配，服务还没 provide，于是路由永远不注册，面板请求全 404。
   * 用 ctx.inject(names, cb) 等到服务出现再挂，缺它就一直只落盘（不影响记账）。
   */
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer', 'connection?'], (inner) => {
        const webServer = inner.webServer ?? (typeof inner.get === 'function' ? inner.get('webServer') : null)
        connection = inner.connection ?? (typeof inner.get === 'function' ? inner.get('connection') : null)
        if (!webServer || typeof webServer.register !== 'function') return
        if (typeof inner.effect === 'function') inner.effect(() => webServer.register(route))
        else webServer.register(route)
      })
    }
  } catch {
    /* 没有路由能力：只做落盘，不提供服务 */
  }

  if (typeof ctx.effect === 'function') ctx.effect(() => cleanup)
  else ctx.on('dispose', cleanup)

  // 给同进程的其它插件/工具一个只读入口（可选消费，不承诺稳定）。
  try {
    if (typeof ctx.provide === 'function') {
      ctx.provide(SERVICE_KEY, { read: store.read, summarize: store.summarize, list: store.listSessions })
    }
  } catch {}
}

/** 仅供离线测试：不参与宿主装配。 */
export const __internal = { API_PREFIX, defaultReplayDir }
