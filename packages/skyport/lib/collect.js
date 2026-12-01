/**
 * 空港总览的数据源：把三个岗位各自看到的一小块事实，拼成一张"今天怎么样"。
 *
 * 一条纪律：**这里不算钱、不查库存、不读文件**。
 * 金额出自航油、会话出自黑匣子、备份出自机库——总览只做四件事：
 * 取值、判空、跨模块对账（比如"花费超了但机库没有近期备份"）、给一句人话结论。
 *
 * 这样做的理由：三个插件各自的口径已经过真机校验；总览再造一套口径，
 * 就一定会出现"面板说 12 块、账本说 11 块"这种没人能解释的差。
 */

const isNum = (value) => typeof value === 'number' && Number.isFinite(value)

function money(amount, currency = 'CNY') {
  if (!isNum(amount)) return '—'
  const symbol = currency === 'CNY' || currency === 'RMB' ? '¥' : currency === 'USD' ? '$' : ''
  if (amount >= 100) return `${symbol}${amount.toFixed(0)}`
  if (amount >= 1) return `${symbol}${amount.toFixed(2)}`
  return `${symbol}${amount.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`
}

function pct(ratio) {
  if (!isNum(ratio)) return '—'
  const value = ratio * 100
  if (value < 0.05) return '0%'
  if (value < 10) return `${value.toFixed(1)}%`
  return `${Math.round(value)}%`
}

/** 黑匣子：会话列表里最近几条 + 今日合计（按会话起点落在今天判断）。 */
function collectRecorder(replay, now) {
  // 黑匣子 provide 出来的键叫 `list`（= store.listSessions）；两个人名并存时都认，
  // 但不要指望对面一定叫 listSessions —— 0.1.0 就是这样把"已安装"读成了"未安装"。
  const list = replay && (typeof replay.listSessions === 'function' ? replay.listSessions : typeof replay.list === 'function' ? replay.list : null)
  if (typeof list !== 'function') {
    return { ok: false, reason: 'not-installed' }
  }
  let sessions = []
  try {
    sessions = list({ limit: 20 }) ?? []
  } catch (error) {
    return { ok: false, reason: 'error', message: String(error?.message ?? error) }
  }
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const dayStartMs = dayStart.getTime()

  // 未收场的会话没有 sum 行，listSessions 给的 cost 是 null。
  // 这时不自己算钱，而是问黑匣子自己的 summarize()——同一份口径，只是另一种读法。
  const costOf = (session) => {
    if (isNum(session.cost?.amount)) return { amount: session.cost.amount, currency: session.cost.currency ?? null }
    if (session.closed === false && typeof replay.summarize === 'function') {
      try {
        const summary = replay.summarize(session.sid)
        const amount = summary?.totals?.cost?.amount
        if (isNum(amount)) return { amount, currency: summary.totals.cost.currency ?? null }
      } catch {
        /* 读不出来就保持未知 */
      }
    }
    return null
  }

  let todayAmount = 0
  let todaySaved = 0
  let todayCurrency = 'CNY'
  let todaySessions = 0
  let todayKnown = 0
  let unknownSessions = 0
  for (const session of sessions) {
    const at = session.startedAt ?? session.lastAt ?? 0
    if (!isNum(at) || at < dayStartMs) continue
    todaySessions += 1
    const cost = costOf(session)
    if (cost) {
      todayAmount += cost.amount
      todayKnown += 1
      if (typeof cost.currency === 'string') todayCurrency = cost.currency
    } else {
      unknownSessions += 1
    }
    if (isNum(session.saved?.amount)) todaySaved += session.saved.amount
  }

  const latest = sessions[0] ?? null
  return {
    ok: true,
    sessions: sessions.length,
    todaySessions,
    todayAmount,
    todayKnown,
    todaySaved,
    todayCurrency,
    unknownSessions,
    latest: latest
      ? {
        sid: latest.sid,
        title: latest.title ?? null,
        cost: latest.cost?.amount ?? null,
        saved: latest.saved?.amount ?? null,
        steps: latest.steps ?? null,
        closed: latest.closed === true,
        lastAt: latest.lastAt ?? null,
      }
      : null,
    totalAmount: sessions.reduce((sum, session) => sum + (isNum(session.cost?.amount) ? session.cost.amount : 0), 0),
  }
}

/** 航油：周期预算与到线动作。 */
function collectFuel(quota) {
  if (!quota || typeof quota.snapshot !== 'function') {
    return { ok: false, reason: 'not-installed' }
  }
  try {
    const state = quota.snapshot()
    const policy = typeof quota.policy === 'function' ? quota.policy() : null
    const diagnostics = typeof quota.diagnostics === 'function' ? quota.diagnostics() : null
    return {
      ok: true,
      period: state.period,
      amount: state.total?.amount ?? null,
      calls: state.total?.calls ?? null,
      saved: state.saved?.amount ?? null,
      limit: state.limit ?? null,
      ratio: state.ratio ?? null,
      remaining: state.remaining ?? null,
      forecast: state.forecast ?? null,
      unknown: state.total?.unknown ?? 0,
      currency: state.currency ?? 'CNY',
      action: policy?.action ?? null,
      warnings: Array.isArray(diagnostics?.warnings) ? diagnostics.warnings : [],
      downgrades: diagnostics?.downgrades ?? 0,
    }
  } catch (error) {
    return { ok: false, reason: 'error', message: String(error?.message ?? error) }
  }
}

/** 机库：备份数量与最近一份。 */
function collectHangar(vault) {
  if (!vault || typeof vault.list !== 'function') {
    return { ok: false, reason: 'not-installed' }
  }
  try {
    const backups = vault.list() ?? []
    // 损坏的那份不能当"最近一份"：面板要指向一个真能用的退回点
    const latest = backups.find((item) => !item.broken) ?? null
    const home = vault.diagnostics?.() ?? null
    return {
      ok: true,
      count: backups.length,
      latest: latest && !latest.broken ? { id: latest.id, at: latest.createdAt, files: latest.files ?? 0, note: latest.note ?? null } : null,
      broken: backups.filter((item) => item.broken).length,
      vaultDir: home?.vaultDir ?? null,
    }
  } catch (error) {
    return { ok: false, reason: 'error', message: String(error?.message ?? error) }
  }
}

/**
 * 跨模块判断：哪些是"事实"，哪些是"提醒"。
 * 每条提醒都要能指向一个用户可以立刻做的动作，否则就是噪音。
 */
function translator(lang) {
  const en = /^en/i.test(String(lang || ''))
  return (zh, english) => (en ? english : zh)
}

/**
 * 整句由服务端拼，但语言得跟宿主一致：面板本身双语，若这句话写死中文，
 * 英文宿主上就会出现"英文标签 + 中文正文"——这正是我们要消掉的混排。
 */
function advise({ recorder, fuel, hangar }, lang) {
  const tr = translator(lang)
  const tips = []

  if (fuel.ok && isNum(fuel.ratio)) {
    if (fuel.ratio >= 1) {
      tips.push({
        level: 'high',
        text: tr(
          `本周期已用 ${pct(fuel.ratio)}，${fuel.action?.atLimit === 'downgrade' ? '请求已按策略降级模型' : '策略未开启降级，可能继续超额'}`,
          `Budget used ${pct(fuel.ratio)} this period — ${fuel.action?.atLimit === 'downgrade' ? 'requests already downgraded by policy' : 'no downgrade policy, overrun continues'}`,
        ),
        action: tr('查看航油', 'Open Fuel'),
      })
    } else if (fuel.ratio >= 0.8) {
      tips.push({ level: 'mid', text: tr(`本周期已用 ${pct(fuel.ratio)}，接近阈值`, `Budget used ${pct(fuel.ratio)} this period — approaching the limit`), action: tr('查看航油', 'Open Fuel') })
    }
  }
  if (fuel.ok && fuel.limit === null) {
    tips.push({ level: 'info', text: tr('还没设预算：现在不拦人，也不会有提醒', 'No budget yet: nothing is blocked and nobody is warned'), action: tr('设置预算', 'Set a budget') })
  }
  if (fuel.ok && fuel.warnings.length > 0) {
    tips.push({ level: 'mid', text: tr(`航油策略有 ${fuel.warnings.length} 条告警：${fuel.warnings[0]}`, `Fuel policy has ${fuel.warnings.length} warning(s): ${fuel.warnings[0]}`), action: tr('查看航油', 'Open Fuel') })
  }
  if (hangar.ok && hangar.count === 0) {
    tips.push({ level: 'mid', text: tr('机库还是空的：装插件前没有可退回的状态', 'Hangar is empty: no state to roll back to before installing'), action: tr('备份一次', 'Take a snapshot') })
  }
  if (hangar.ok && hangar.broken > 0) {
    tips.push({ level: 'high', text: tr(`有 ${hangar.broken} 份备份校验不通过`, `${hangar.broken} snapshot(s) failed verification`), action: tr('查看机库', 'Open Hangar') })
  }
  if (recorder.ok && recorder.unknownSessions > 0) {
    tips.push({ level: 'info', text: tr(`今天有 ${recorder.unknownSessions} 个会话的金额无法计算（模型不在价表里）`, `${recorder.unknownSessions} session(s) today have unknown cost (model not in the price table)`), action: tr('查看黑匣子', 'Open Black Box') })
  }
  if (!recorder.ok || !fuel.ok || !hangar.ok) {
    const missing = [
      !recorder.ok ? tr('黑匣子', 'Black Box') : null,
      !fuel.ok ? tr('航油', 'Fuel') : null,
      !hangar.ok ? tr('机库', 'Hangar') : null,
    ].filter(Boolean)
    tips.push({ level: 'info', text: tr(`未安装：${missing.join(' / ')}（其它模块照常工作）`, `Not installed: ${missing.join(' / ')} (other modules keep working)`), action: tr('查看安装', 'How to install') })
  }

  return tips
}

function headlineOf({ recorder, fuel, hangar }, lang) {
  const tr = translator(lang)
  const en = /^en/i.test(String(lang || ''))
  const open = en ? ', ' : '，'
  const end = en ? '.' : '。'

  if (!recorder.ok && !fuel.ok && !hangar.ok) {
    return tr('三件套都没装：现在只能看到一个空港的壳', 'None of the three stations is installed — Skyport is just an empty shell')
  }

  const parts = []
  if (recorder.ok) {
    if (recorder.todaySessions === 0) parts.push(tr('今天还没有会话记录', 'no sessions today yet'))
    else if (recorder.todayKnown === 0) parts.push(tr(`今天 ${recorder.todaySessions} 个会话，金额暂时未知`, `${recorder.todaySessions} session(s) today, cost still unknown`))
    else parts.push(tr(`今天 ${recorder.todaySessions} 个会话花了 ${money(recorder.todayAmount, recorder.todayCurrency)}`, `${recorder.todaySessions} session(s) today, ${money(recorder.todayAmount, recorder.todayCurrency)} spent`))
  }
  if (fuel.ok && fuel.limit !== null) {
    parts.push(tr(`本周期额度用了 ${pct(fuel.ratio)}（剩 ${money(fuel.remaining, fuel.currency)}）`, `budget used ${pct(fuel.ratio)} this period (${money(fuel.remaining, fuel.currency)} left)`))
  } else if (fuel.ok) {
    parts.push(tr('预算未设置', 'no budget set'))
  }
  if (hangar.ok) {
    parts.push(hangar.count > 0 ? tr(`机库有 ${hangar.count} 份备份`, `${hangar.count} snapshot(s) in Hangar`) : tr('机库为空', 'Hangar is empty'))
  }
  return parts.join(open) + end
}

/**
 * @param {{replay?: object, quota?: object, vault?: object, now?: number}} sources
 */
export function collectSummary(sources = {}) {
  const now = sources.now ?? Date.now()
  const recorder = collectRecorder(sources.replay, now)
  const fuel = collectFuel(sources.quota)
  const hangar = collectHangar(sources.vault)
  const modules = { recorder, fuel, hangar }
  return {
    generatedAt: now,
    modules,
    tips: advise(modules, sources.lang),
    headline: headlineOf(modules, sources.lang),
  }
}

export const __internal = { money, pct, collectRecorder, collectFuel, collectHangar, advise, headlineOf }
