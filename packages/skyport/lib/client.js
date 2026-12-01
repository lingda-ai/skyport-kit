/**
 * @lingda-ai/dsh-plugin-skyport —— Client 半（右侧栏「空港」tab）
 *
 * 这一屏的职责只有一个：五秒内回答"今天这个 Agent 花得对吗、要不要动手"。
 * 所以它只放四张数字卡 + 一条结论 + 若干条带动作的提醒，不放下钻细节——
 * 细节在各自岗位的 tab 里，那里才有权限与上下文。
 */

window.__ModuleLoader__.load({
  id: '@lingda-ai/dsh-plugin-skyport',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const ID = '@lingda-ai/dsh-plugin-skyport'
    const KIND = 'skyport.overview'
    const API = '/dsh-skyport/api'

    const C = {
      t1: '#1f2733', t2: '#5a6472', t3: '#64707f', t4: '#8a93a0',
      hair: '#eef1f5', card: '#fafbfd', green: '#2f7d64', amber: '#c98a12', red: '#b4453c', blue: '#2f6feb',
    }

    const DICT = {
      zh: {
        title: '空港',
        guideDesc: '一张图看懂：今天花了多少、预算还剩多少、改坏了能不能退回',
        refresh: '刷新',
        loading: '正在汇总…',
        errTitle: '汇总失败',
        todayCost: '今天花费',
        budget: '本周期预算',
        sessions: '今日会话',
        backups: '机库备份',
        notSet: '未设置',
        notInstalled: '未安装',
        online: '在线',
        savedToday: '缓存已省 {v}',
        noLimit: '设一个额度后，到线才会提醒或降级',
        remaining: '剩 {v}',
        calls: '{n} 次调用',
        latestBackup: '最近 {id}',
        noBackup: '还没备过：装插件前拍一张',
        tips: '需要你动手的',
        allGood: '没有需要立刻处理的事',
        entries: '三个岗位',
        entryRecorder: '黑匣子 · 每一步花了多少',
        entryFuel: '航油 · 这个周期还能花多少',
        entryHangar: '机库 · 改坏了退回到哪一份',
        entryHint: '在右侧栏切换对应 tab 查看明细',
        unknownNote: '{n} 个会话金额未知（模型不在价表里）',
      },
      en: {
        title: 'Skyport',
        guideDesc: 'One screen: today’s spend, budget left, and whether you can roll back',
        refresh: 'Refresh',
        loading: 'Aggregating…',
        errTitle: 'Aggregation failed',
        todayCost: 'Today',
        budget: 'Budget',
        sessions: 'Sessions today',
        backups: 'Snapshots',
        notSet: 'not set',
        notInstalled: 'not installed',
        online: 'online',
        savedToday: 'saved {v}',
        noLimit: 'Set a budget to get warnings or downgrades',
        remaining: '{v} left',
        calls: '{n} calls',
        latestBackup: 'latest {id}',
        noBackup: 'No snapshot yet — take one before installing plugins',
        tips: 'Needs your attention',
        allGood: 'Nothing urgent right now',
        entries: 'Three stations',
        entryRecorder: 'Recorder · what each step cost',
        entryFuel: 'Fuel · what is left this period',
        entryHangar: 'Hangar · which snapshot to return to',
        entryHint: 'Switch tabs in the right sidebar for detail',
        unknownNote: '{n} sessions with unknown cost (model not in price table)',
      },
    }

    let T = DICT.zh
    let LANG = 'zh'   // 服务端那句 headline 也要跟着语言走

    function getService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') return ctx.get(name) ?? null
        return (ctx && ctx[name]) ?? null
      } catch {
        return null
      }
    }

    // 语言策略：跟随宿主，中文兜底。
    // 1) localStorage 显式覆盖（运维/调试用，优先级最高）
    // 2) 宿主 locale 服务快照（0.2.x 的 ctx.locale.getSnapshot().active，用户在设置里切语言即生效）
    // 3) <html lang>（宿主会把当前语言同步到文档上）
    // 4) navigator.language（浏览器语言）
    // 5) 都判不出来 → 中文（套件主用户是中国团队）
    // 只支持 zh / en 两本字典，其它语种一律回落英文，避免中文正文混进日/法界面。
    function serviceOf(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const value = ctx.get(name)
          if (value) return value
        }
      } catch { /* 服务未注册 */ }
      try { return (ctx && ctx[name]) || null } catch { return null }
    }

    function hostLocaleId(ctx) {
      const svc = serviceOf(ctx, 'locale')
      if (!svc) return ''
      try {
        if (typeof svc.getSnapshot === 'function') {
          const snap = svc.getSnapshot()
          if (snap && (snap.active || snap.id)) return String(snap.active || snap.id)
        }
        if (typeof svc.id === 'string') return svc.id
        if (typeof svc.getLocale === 'function') {
          const value = svc.getLocale()
          if (typeof value === 'string') return value
          if (value && value.id) return String(value.id)
        }
      } catch { /* 快照读失败就往下走 */ }
      return ''
    }

    function pickLocale(id) {
      if (!id) return ''
      return /^zh/i.test(id) ? 'zh' : 'en'
    }

    function detectLocale(ctx) {
      let override = ''
      try {
        for (const key of ['dsh.locale', 'dsh-locale', 'locale']) {
          const value = localStorage.getItem(key)
          if (value) { override = value; break }
        }
      } catch { override = '' }
      if (override) return pickLocale(override)

      const host = hostLocaleId(ctx)
      if (host) return pickLocale(host)

      let docLang = ''
      try { docLang = (document.documentElement && document.documentElement.lang) || document.lang || '' } catch { docLang = '' }
      if (docLang) return pickLocale(docLang)

      let navLang = ''
      try { navLang = navigator.language || '' } catch { navLang = '' }
      if (navLang) return pickLocale(navLang)

      return 'zh'
    }

    // 宿主切语言不必重开页面：订阅 locale 变更 → 重算 T → 通知已挂载的面板重渲染
    const localeListeners = new Set()
    function useLocaleTick() {
      const [, setTick] = useState(0)
      useEffect(() => {
        const listener = () => setTick((n) => n + 1)
        localeListeners.add(listener)
        return () => { localeListeners.delete(listener) }
      }, [])
    }

    function followHostLocale(ctx) {
      const svc = serviceOf(ctx, 'locale')
      if (!svc || typeof svc.subscribe !== 'function') return
      const refresh = () => {
        T = DICT[detectLocale(ctx)] || DICT.zh
        LANG = detectLocale(ctx)
        for (const listener of [...localeListeners]) {
          try { listener() } catch { /* 面板已卸载 */ }
        }
      }
      try {
        ctx.effect(() => svc.subscribe(refresh), 'locale: follow host locale')
      } catch {
        const off = svc.subscribe(refresh)
        if (typeof off === 'function' && typeof ctx.on === 'function') ctx.on('dispose', off)
      }
    }
    // 备份 id 是 20261129-230801 这种机器时间戳，界面上换成 11/29 23:08
    function stampLabel(id) {
      const m = /^(\d{4})(\d{2})(\d{2})-([\d]{2})(\d{2})/.exec(String(id || ''))
      if (!m) return String(id || '')
      return `${m[2]}/${m[3]} ${m[4]}:${m[5]}`
    }

    function money(amount, currency) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—'
      const symbol = !currency || currency === 'CNY' || currency === 'RMB' ? '¥' : currency === 'USD' ? '$' : ''
      if (Math.abs(amount) >= 100) return symbol + amount.toFixed(0)
      if (Math.abs(amount) >= 1) return symbol + amount.toFixed(2)
      return symbol + amount.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
    }

    function pct(ratio) {
      if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '—'
      const value = ratio * 100
      // 0 就写 0%，别写 0.0%；小于 1% 时才保留一位，避免"看起来像没数据"
      if (value < 0.05) return '0%'
      if (value < 10) return value.toFixed(1) + '%'
      return Math.round(value) + '%'
    }

    function fillOf(ratio) {
      if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return C.t4
      if (ratio >= 1) return C.red
      if (ratio >= 0.8) return C.amber
      return C.blue
    }

    async function getJson(signal) {
      const response = await fetch(API + '?summary=1&lang=' + LANG, { signal, headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const data = await response.json()
      if (!data || data.ok !== true) throw new Error((data && data.error) || '汇总失败')
      return data
    }

    function Card(props) {
      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 68,
          background: '#fff', border: '1px solid #e9edf3',
          borderRadius: 10, padding: '10px 11px',
        },
      },
      h('div', { style: { fontSize: 10.5, color: C.t3, marginBottom: 4, whiteSpace: 'nowrap' } }, props.label),
      h('div', {
        style: {
          fontSize: 17, fontWeight: 600, color: props.tone || C.t1, lineHeight: 1.2,
          fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
        },
      }, props.value),
      props.hint
        ? h('div', { style: { marginTop: 'auto', paddingTop: 4, fontSize: 10, color: C.t4, lineHeight: 1.45 } }, props.hint)
        : h('div', { style: { marginTop: 'auto' } }))
    }

    function Panel() {
      useLocaleTick()
      const [data, setData] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [tick, setTick] = useState(0)
      const alive = useRef(true)

      useEffect(() => () => { alive.current = false }, [])

      useEffect(() => {
        const controller = new AbortController()
        setLoading(true)
        getJson(controller.signal)
          .then((payload) => {
            if (!alive.current) return
            setData(payload)
            setError(null)
            setLoading(false)
          })
          .catch((cause) => {
            if (cause && cause.name === 'AbortError') return
            if (!alive.current) return
            setError(cause.message || '读取失败')
            setLoading(false)
          })
        return () => controller.abort()
      }, [tick, LANG])

      const refresh = useCallback(() => setTick((n) => n + 1), [])

      const head = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 8px', borderBottom: '1px solid ' + C.hair },
      },
      h('span', { style: { fontSize: 13, fontWeight: 600, color: C.t1 } }, T.title),
      h('button', {
        type: 'button', onClick: refresh,
        style: {
          marginLeft: 'auto', border: '1px solid #d8dee7', background: '#fff',
          borderRadius: 7, padding: '3px 9px', fontSize: 11.5, color: C.t2, cursor: 'pointer',
        },
      }, T.refresh))

      if (loading && !data) {
        return h('div', null, head, h('div', { style: { padding: '16px 14px', fontSize: 11.5, color: C.t3 } }, T.loading))
      }
      if (error) {
        return h('div', null, head,
          h('div', { style: { padding: '16px 14px' } },
            h('div', { style: { fontSize: 13, fontWeight: 600, color: C.t1, marginBottom: 6 } }, T.errTitle),
            h('div', { style: { fontSize: 11.5, color: C.t2, lineHeight: 1.7 } }, error)))
      }

      const { modules, tips, headline } = data
      const recorder = modules.recorder
      const fuel = modules.fuel
      const hangar = modules.hangar

      const fuelValue = fuel.ok
        ? fuel.limit === null ? T.notSet : pct(fuel.ratio)
        : T.notInstalled
      const fuelHint = fuel.ok
        ? fuel.limit === null
          ? T.noLimit
          : T.remaining.replace('{v}', money(fuel.remaining, fuel.currency)) + ' · ' + T.calls.replace('{n}', String(fuel.calls ?? 0))
        : null

      // 进度条：轨道要看得见，80% 处有一条刻度——那是"开始提醒"的线，比数字更好读
      const bar = fuel.ok && typeof fuel.ratio === 'number'
        ? h('div', {
          style: {
            position: 'relative', marginTop: 9, height: 6, background: '#e9edf4',
            borderRadius: 999, overflow: 'hidden',
          },
        },
        h('div', {
          style: {
            width: Math.min(100, Math.max(1.5, fuel.ratio * 100)) + '%', height: '100%',
            background: fillOf(fuel.ratio), borderRadius: 999,
          },
        }),
        h('div', {
          style: {
            position: 'absolute', left: '80%', top: 0, bottom: 0, width: 1,
            background: '#c3cbd8',
          },
        }))
        : null

      return h('div', null,
        head,

        h('div', { style: { padding: '12px 14px 0' } },
          h('div', { style: { fontSize: 12.5, lineHeight: 1.6, color: C.t1 } }, headline),
          bar),

        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, padding: '10px 14px 0' } },
          h(Card, {
            label: T.todayCost,
            value: recorder.ok ? money(recorder.todayAmount, recorder.todayCurrency) : '—',
            hint: recorder.ok && recorder.todaySaved > 0 ? T.savedToday.replace('{v}', money(recorder.todaySaved, recorder.todayCurrency)) : null,
          }),
          h(Card, {
            label: T.budget,
            value: fuelValue,
            tone: fuel.ok && typeof fuel.ratio === 'number' && fuel.ratio >= 0.8 ? fillOf(fuel.ratio) : null,
            hint: fuelHint,
          })),

        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, padding: '8px 14px 0' } },
          h(Card, {
            label: T.sessions,
            value: recorder.ok ? String(recorder.todaySessions) : T.notInstalled,
            hint: recorder.ok && recorder.unknownSessions > 0
              ? T.unknownNote.replace('{n}', String(recorder.unknownSessions))
              : null,
          }),
          h(Card, {
            label: T.backups,
            value: hangar.ok ? String(hangar.count) : T.notInstalled,
            hint: hangar.ok
              ? (hangar.latest ? T.latestBackup.replace('{id}', stampLabel(hangar.latest.id)) : T.noBackup)
              : null,
          })),

        h('div', { style: { padding: '12px 14px 0' } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.t1, borderTop: '1px solid ' + C.hair, paddingTop: 8 } }, T.tips),
          tips.length === 0
            ? h('div', { style: { padding: '6px 0', fontSize: 11, color: C.t3 } }, T.allGood)
            : tips.map((tip, index) => h('div', {
              key: index,
              style: { display: 'flex', gap: 7, padding: '4px 0', alignItems: 'baseline' },
            },
            h('span', {
              style: {
                width: 5, height: 5, flex: 'none', borderRadius: 999, marginTop: 5,
                background: tip.level === 'high' ? C.red : tip.level === 'mid' ? C.amber : C.t4,
              },
            }),
            h('span', { style: { flex: 1, minWidth: 0, fontSize: 11, lineHeight: 1.6, color: C.t2 } }, tip.text),
            h('span', { style: { fontSize: 10, color: C.blue, whiteSpace: 'nowrap' } }, tip.action)))),

        h('div', { style: { padding: '12px 14px 14px' } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.t1, borderTop: '1px solid ' + C.hair, paddingTop: 8 } }, T.entries),
          [
            [T.entryRecorder, recorder.ok],
            [T.entryFuel, fuel.ok],
            [T.entryHangar, hangar.ok],
          ].map(([label, installed], index) => h('div', {
            key: index,
            style: { display: 'flex', gap: 8, padding: '5px 0', alignItems: 'baseline', opacity: installed ? 1 : 0.55 },
          },
          h('span', { style: { flex: 1, minWidth: 0, fontSize: 11.5, color: C.t2 } }, label),
          h('span', {
            style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10, color: installed ? C.green : C.t4, whiteSpace: 'nowrap' },
          },
          h('span', {
            style: {
              width: 6, height: 6, borderRadius: 999,
              background: installed ? C.green : '#d5dbe4',
            },
          }),
          installed ? T.online : T.notInstalled))),
          h('div', { style: { marginTop: 6, fontSize: 10.5, color: C.t4 } }, T.entryHint)))
    }

    function makeTitle() {
      return function Title() {
        useLocaleTick()
        return h('span', { style: { fontSize: 12, fontWeight: 600, color: C.t1 } }, T.title)
      }
    }

    function apply(ctx) {
      if (!ctx) return
      T = DICT[detectLocale(ctx)] || DICT.zh
      LANG = detectLocale(ctx)
      followHostLocale(ctx)

      const tabs = getService(ctx, 'sidebarRightTabs')
      const slots = getService(ctx, 'slots')
      let disposers = []

      if (tabs && typeof tabs.register === 'function') {
        try {
          disposers.push(tabs.register({
            id: ID,
            kind: KIND,
            title: () => T.title,
            priority: 'extension',
            keepMounted: false,
            guide: [{ id: 'skyport.open', order: 10, title: () => T.title, description: () => T.guideDesc }],
          }))
        } catch (error) {
          console.warn('[skyport] 右栏 tab 登记失败：', error)
        }
      }

      if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
        try {
          disposers.push(slots.inject('sidebar.right.pane.tab', () =>
            slots.register({ name: 'sidebar.right.pane.tab', key: ID }, Panel)))
          disposers.push(slots.inject('sidebar.right.pane.tab.title', () =>
            slots.register({ name: 'sidebar.right.pane.tab.title', key: ID }, makeTitle())))
        } catch (error) {
          console.warn('[skyport] 面板挂载失败：', error)
        }
      }

      const cleanup = () => {
        for (const dispose of disposers) {
          try {
            dispose && dispose()
          } catch {}
        }
        disposers = []
      }
      if (typeof ctx.effect === 'function') ctx.effect(() => cleanup)
      else if (typeof ctx.on === 'function') ctx.on('dispose', cleanup)
    }

    return {
      inject: ['sidebarRightTabs'],
      apply,
      __test: { money, pct, fillOf, detectLocale, hostLocaleId, pickLocale, DICT, apply },
    }
  },
})
