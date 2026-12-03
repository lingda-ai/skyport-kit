/**
 * @lingda-ai/dsh-plugin-replay —— Client 半（右侧栏「黑匣子」tab）
 *
 * 形态：宿主把每个插件的 client.js 原样拼成一个 classic script，
 * 所以这里**不能出现 import / export**，只有一次 window.__ModuleLoader__.load()。
 *
 * 数据通道：同源 `GET /dsh-ops/api`（Host 半只读投影，不落盘到浏览器）。
 * 布局硬约束：右栏最窄 300px 可用；所有数字列固定宽度、长文本省略号。
 */

window.__ModuleLoader__.load({
  id: '@lingda-ai/dsh-plugin-replay',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useMemo } = React

    /** seat key 与 tab 类型共用。 */
    const ID = '@lingda-ai/dsh-plugin-replay'
    /** openTab 用的判别串。 */
    const KIND = 'replay.blackbox'
    const API = '/dsh-ops/api'

    const C = {
      bg: 'transparent',
      card: '#fff',
      line: '#e3e8ef',
      hair: '#eef1f5',
      t1: '#1f2733',
      t2: '#5a6472',
      t3: '#64707f',
      t4: '#8a93a0',
      green: '#2f7d64',
      amber: '#c98a12',
      red: '#b4453c',
      blue: '#2f6feb',
    }

    // #region 文案
    /**
     * 双语文案。宿主给多少种语言是它的事，这里只保证"至少中英都像人话"：
     * 市场面向海外时，一个只有中文的面板等于没做。
     */
    const DICT = {
      zh: {
        title: '黑匣子',
        guideDesc: '会话回放：每一步做了什么、花了多少、成没成',
        kCost: '本次花费',
        kSteps: '步数',
        kSaved: '缓存已省',
        measIn: '输入',
        measCache: '缓存',
        measOut: '输出',
        measCacheWrite: '缓存写',
        tabTimeline: '时间轴',
        tabHotspot: '热点',
        tabCompare: '对比',
        refresh: '刷新',
        loading: '正在读回放…',
        emptyTitle: '这个会话还没有记录',
        emptyBody: '发一条消息就开始记录。只记结构（动作、金额、成败），不记对话内容。',
        emptyHint: '一直为空？确认插件已在 profile 中启用，且 `~/.dsh/ops/replay` 可写。',
        errTitle: '回放读不出来',
        filterAll: '全部',
        filterCostly: '只看贵的',
        filterFailed: '只看失败',
        secTool: '按工具（谁让它变贵的）',
        secModel: '按模型',
        noCost: '费率未知，本次不计价',
        comparePick: '选两个会话做对比',
        compareNeed: '已选 {n}/2',
        compareNote: '两段会话的差异（仅同工作区可作同条件对照）',
        compareOtherCwd: '非同工作区，仅作参考',
        privacy: '不含对话内容：无 prompt / 工具参数 / 返回 / 绝对路径',
        attribution: '归因只有 exact / none 两档，拿不到确切来源就写「未归因」',
        unknown: '未归因',
        noAttr: '没有可归因的成本',
        unknownRate: '条费率未知，未计入合计',
        truncated: '该会话超过记录上限，早期明细已折叠',
        collapsed: '已折叠 {n} 步',
        earlierMerged: '早期明细已合并',
        errCode: '错误码',
        pending: '结果未回',
        done: '完成',
        compaction: '上下文压缩',
        event: '事件',
        model: '模型',
        tool: '工具',
        failed: '失败',
        neutral: '折叠',
        costShare: '成本占比',
        callCount: '调用次数',
        closed: '已收场',
        opening: '进行中',
        filterEmpty: '这个筛选下没有记录',
        filterEmptyBody: '换个筛选条件；失败项只在工具出错时才有。',
        savedPrefix: '缓存已省 ',
      },
      en: {
        title: 'Black Box',
        guideDesc: 'Session replay: what each step did, what it cost, whether it worked',
        kCost: 'Cost',
        kSteps: 'Steps',
        kSaved: 'Saved',
        measIn: 'in',
        measCache: 'cache',
        measOut: 'out',
        measCacheWrite: 'cache write',
        tabTimeline: 'Timeline',
        tabHotspot: 'Hotspots',
        tabCompare: 'Compare',
        refresh: 'Refresh',
        loading: 'Reading replay…',
        emptyTitle: 'Nothing recorded for this session yet',
        emptyBody: 'Send one message to start. Only structure is kept (actions, cost, outcome) — never the conversation text.',
        emptyHint: 'Always empty? Check the plugin is enabled in this profile and `~/.dsh/ops/replay` is writable.',
        errTitle: 'Replay unavailable',
        filterAll: 'All',
        filterCostly: 'Costliest',
        filterFailed: 'Failed',
        secTool: 'By tool (who made it expensive)',
        secModel: 'By model',
        noCost: 'Rate unknown, not priced',
        comparePick: 'Pick two sessions to compare',
        compareNeed: '{n}/2 selected',
        compareNote: 'Difference between two sessions (same workspace only is a fair comparison)',
        compareOtherCwd: 'Different workspace — reference only',
        privacy: 'No conversation content: no prompts, tool arguments, results or absolute paths',
        attribution: 'Attribution is exact-or-none only; without a certain source it says "unattributed"',
        unknown: 'Unattributed',
        noAttr: 'No attributable cost',
        unknownRate: 'entries have no rate, excluded from the total',
        truncated: 'Session exceeded the record limit; early details were collapsed',
        collapsed: '{n} steps collapsed',
        earlierMerged: 'early details merged',
        errCode: 'error code',
        pending: 'no result yet',
        done: 'done',
        compaction: 'Compaction',
        event: 'Event',
        model: 'model',
        tool: 'tool',
        failed: 'failed',
        neutral: 'collapsed',
        costShare: 'Share of cost',
        callCount: 'Calls',
        closed: 'closed',
        opening: 'live',
        filterEmpty: 'Nothing under this filter',
        filterEmptyBody: 'Try another filter; failures only appear when a tool errors.',
        savedPrefix: 'cache saved ',
      },
    }

    /** 当前语言表；apply() 时按宿主 locale 切一次。 */
    let T = DICT.zh
    // #endregion

    // #region 格式化
    function money(cost) {
      if (!cost || !Number.isFinite(cost.amount)) return null
      const symbol = cost.currency === 'CNY' ? '¥' : cost.currency === 'USD' ? '$' : ''
      const amount = cost.amount
      const digits = Math.abs(amount) >= 0.1 ? 2 : 4
      return symbol + amount.toFixed(digits)
    }

    function tokens(value) {
      if (!Number.isFinite(value) || value <= 0) return null
      if (value >= 1e6) return (value / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M'
      if (value >= 1e3) return (value / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
      return String(value)
    }

    function duration(ms) {
      if (!Number.isFinite(ms)) return null
      if (ms < 1000) return Math.round(ms) + 'ms'
      if (ms < 60000) return (ms / 1000).toFixed(1) + 's'
      const m = Math.floor(ms / 60000)
      const s = Math.round((ms % 60000) / 1000)
      return m + 'm' + (s > 0 ? s + 's' : '')
    }

    function clockOf(at) {
      if (!Number.isFinite(at)) return '—'
      const d = new Date(at)
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    }

    function coordsOf(row) {
      if (row.turn === undefined || row.step === undefined) return null
      return 'T' + row.turn + '·S' + row.step
    }

    function measText(rows) {
      const parts = []
      for (const row of rows) {
        for (const m of row.meas || []) {
          // 计量单位也得跟语言走：英文宿主上出现"输入 1.2k"就是混排
          const label = m.unit === 'token.input' ? T.measIn
            : m.unit === 'token.cache_read' ? T.measCache
              : m.unit === 'token.output' ? T.measOut
                : m.unit === 'token.cache_write' ? T.measCacheWrite : m.unit
          const value = tokens(m.value)
          if (value) parts.push(label + ' ' + value)
        }
      }
      return parts.join(' · ')
    }

    function opLabel(row) {
      if (row.op === 'model.call') return { text: T.model, tone: 'model' }
      if (row.op === 'tool.call') {
        if (row.ok === false) return { text: T.failed, tone: 'err' }
        return { text: T.tool, tone: 'tool' }
      }
      if (row.op === 'compaction') return { text: T.compaction, tone: 'neutral' }
      if (row.op === 'aggr') return { text: T.neutral, tone: 'neutral' }
      return { text: row.op || T.event, tone: 'neutral' }
    }

    // #endregion

    // #region 取数
    async function getJson(query, signal) {
      const response = await fetch(API + '?' + query, { signal, headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const data = await response.json()
      if (!data || data.ok !== true) throw new Error((data && data.error) || '查询失败')
      return data
    }

    /** 会话 id 的来源：tab 的 props 优先，取不到再退回最近一个回放。 */
    function pickSessionId(props) {
      const candidates = [
        props && props.session && props.session.id,
        props && props.sessionId,
        props && props.session && props.session.sessionId,
        props && props.session && props.session.header && props.session.header.id,
      ]
      for (const value of candidates) {
        if (typeof value === 'string' && value.length > 0) return value
      }
      return null
    }
    // #endregion

    // #region 视图
    function Chip(props) {
      const on = props.on
      const style = {
        border: '1px solid ' + (on ? C.t1 : '#dfe4ec'),
        background: on ? C.t1 : '#fff',
        color: on ? '#fff' : C.t2,
        borderRadius: 999,
        padding: '2px 9px',
        fontSize: 11,
        cursor: 'pointer',
        lineHeight: 1.6,
      }
      return h('button', { type: 'button', style, onClick: props.onClick }, props.label)
    }

    function Empty(props) {
      return h('div', { style: { padding: '18px 14px 14px' } },
        h('div', { style: { fontSize: 14, fontWeight: 600, color: C.t1, marginBottom: 6 } }, props.title),
        h('div', { style: { fontSize: 11.5, lineHeight: 1.7, color: C.t2 } }, props.body),
        props.hint
          ? h('div', {
            style: {
              marginTop: 12, padding: '8px 10px', background: '#f6f8fb',
              borderLeft: '2px solid ' + C.t3, borderRadius: '0 8px 8px 0',
              fontSize: 11, lineHeight: 1.7, color: C.t2,
            },
          }, props.hint)
          : null,
      )
    }

    function SpanRow(props) {
      const row = props.row
      const op = opLabel(row)
      const isAggr = row.op === 'aggr'
      const amount = money(row.cost)
      const dur = duration(row.durMs)
      const coords = coordsOf(row)

      const toneBg = op.tone === 'model' ? '#eaf0fb'
        : op.tone === 'tool' ? '#edf6f1'
          : op.tone === 'err' ? '#fbeeec' : '#eef1f5'
      const toneFg = op.tone === 'model' ? '#2f5fb3'
        : op.tone === 'tool' ? '#2f7d64'
          : op.tone === 'err' ? '#b4453c' : C.t2

      const name = isAggr
        ? T.collapsed.replace('{n}', String(row.aggr))
        : row.op === 'model.call'
          ? (row.model || '未知模型')
          : row.op === 'tool.call'
            ? (row.tool || '未知工具')
            : row.op === 'compaction' ? T.compaction : T.event

      const sub = isAggr
        ? measText([row]) || '早期明细已合并'
        : row.op === 'model.call'
          ? (measText([row]) || (row.costReason ? T.noCost : ''))
          : row.op === 'tool.call'
            ? (row.ok === false ? T.errCode + ' ' + (row.errCode || 'error') : (row.ok === null ? T.pending : T.done))
            : ''

      const barWidth = isAggr ? 100
        : (row.op === 'model.call' && amount && props.maxAmount > 0)
          ? Math.max(6, Math.round((row.cost.amount / props.maxAmount) * 100))
          : 0

      return h('div', {
        style: {
          display: 'flex', gap: 10, padding: '7px 0',
          borderTop: '1px solid ' + C.hair, alignItems: 'flex-start',
        },
      },
      h('div', { style: { width: 46, flex: 'none', fontSize: 11, lineHeight: 1.5, color: C.t3 } },
        h('b', { style: { display: 'block', color: C.t2, fontWeight: 500, fontVariantNumeric: 'tabular-nums' } }, clockOf(row.at)),
        coords ? coords : null,
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: C.t1 } },
          h('span', {
            style: {
              fontSize: 10, padding: '1px 5px', borderRadius: 4,
              background: toneBg, color: toneFg, flex: 'none',
            },
          }, op.text),
          h('span', {
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: name,
          }, name),
        ),
        sub
          ? h('div', {
            style: {
              fontSize: 11, color: C.t3, marginTop: 2,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, sub)
          : null,
        barWidth > 0 && props.count > 1
          ? h('div', { style: { height: 2, borderRadius: 2, background: '#f2f5f9', marginTop: 6, maxWidth: '62%', overflow: 'hidden' } },
            h('i', {
              style: {
                display: 'block', height: '100%', width: barWidth + '%',
                background: op.tone === 'err' ? '#d9a49c' : op.tone === 'model' ? '#aebfd8' : '#d3dbe6',
                borderRadius: 2,
              },
            }))
          : null,
      ),
      h('div', {
        style: {
          width: 58, flex: 'none', textAlign: 'right', fontSize: 12,
          color: amount ? C.t1 : C.t3, lineHeight: 1.5, fontVariantNumeric: 'tabular-nums',
        },
      },
      amount || (row.op === 'tool.call' ? '—' : ''),
      h('span', { style: { display: 'block', fontSize: 10.5, color: C.t3 } }, dur || ''),
      ),
      )
    }

    function Timeline(props) {
      const rows = props.rows
      const maxAmount = useMemo(() => {
        let max = 0
        for (const row of rows) {
          if (row.cost && Number.isFinite(row.cost.amount) && row.cost.amount > max) max = row.cost.amount
        }
        return max
      }, [rows])

      const filtered = useMemo(() => {
        if (props.filter === 'failed') return rows.filter((row) => row.op === 'tool.call' && row.ok === false)
        if (props.filter === 'costly') {
          const threshold = maxAmount * 0.5
          return rows.filter((row) => row.cost && row.cost.amount >= threshold && threshold > 0)
            .concat(rows.filter((row) => row.op === 'aggr'))
            .slice(0, 40)
        }
        return rows
      }, [rows, props.filter, maxAmount])

      if (filtered.length === 0) {
        return h(Empty, {
          title: props.filter === 'all' ? T.emptyTitle : T.filterEmpty,
          body: props.filter === 'all' ? T.emptyBody : T.filterEmptyBody,
          hint: props.filter === 'all' ? T.emptyHint : null,
        })
      }

      return h('div', { style: { padding: '2px 14px 6px' } },
        filtered.map((row) => h(SpanRow, {
          key: row.eid || (row.op + row.at), row, maxAmount, count: filtered.length,
        })),
      )
    }

    function BarList(props) {
      const list = props.list
      if (!list || list.length === 0) {
        return h('div', { style: { fontSize: 11.5, color: C.t3, padding: '6px 0' } }, T.noAttr)
      }
      return h('div', null, list.map((item) => h('div', { key: item.key, style: { padding: '5px 0' } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: C.t2 } },
          h('span', {
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: item.key,
          }, item.key),
          h('span', { style: { color: C.t1, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } },
            (money(item) || '—') + (item.share === null ? '' : ' · ' + item.share + '%')),
        ),
        h('div', { style: { height: 6, borderRadius: 3, background: '#f0f3f7', marginTop: 4, overflow: 'hidden' } },
          h('i', {
            style: {
              display: 'block', height: '100%', borderRadius: 3, background: '#9fb0c9',
              width: Math.max(2, Math.min(100, item.share === null ? 4 : item.share)) + '%',
            },
          })),
      )))
    }

    function Hotspot(props) {
      const data = props.data
      if (!data) return h('div', { style: { padding: '14px', fontSize: 11.5, color: C.t3 } }, T.loading)
      const totals = data.totals || {}
      const cost = money(totals.cost)
      return h('div', null,
        h('div', { style: { padding: '12px 14px 4px' } },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 22, fontWeight: 600, color: C.t1, fontVariantNumeric: 'tabular-nums' } }, cost || '—'),
            h('span', { style: { fontSize: 11, color: C.t3 } },
              (totals.calls || 0) + ' 次调用 · ' + (totals.steps || 0) + ' 步'),
          ),
          totals.cost && totals.cost.unknownEntries > 0
            ? h('div', { style: { marginTop: 4, fontSize: 11, color: C.amber } },
              totals.cost.unknownEntries + ' ' + T.unknownRate)
            : null,
        ),
        h('div', { style: { padding: '0 14px 10px' } },
          h('div', {
            style: {
              display: 'flex', alignItems: 'center', gap: 6, padding: '8px 0 2px',
              borderTop: '1px solid ' + C.hair, fontSize: 12, fontWeight: 600, color: C.t1,
            },
          }, T.secTool, h('span', { style: { marginLeft: 'auto', fontSize: 11, fontWeight: 400, color: C.t3 } }, '成本占比')),
          h(BarList, { list: data.byTool }),
        ),
        h('div', { style: { padding: '0 14px 10px' } },
          h('div', {
            style: {
              display: 'flex', alignItems: 'center', gap: 6, padding: '8px 0 2px',
              borderTop: '1px solid ' + C.hair, fontSize: 12, fontWeight: 600, color: C.t1,
            },
          }, T.secModel, h('span', { style: { marginLeft: 'auto', fontSize: 11, fontWeight: 400, color: C.t3 } }, '调用次数')),
          h(BarList, { list: data.byModel }),
        ),
      )
    }

    function CompareRow(props) {
      const item = props.item
      const picked = props.picked
      const cost = money(item.cost)
      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0',
          borderTop: '1px solid ' + C.hair, cursor: 'pointer',
        },
        onClick: () => props.onToggle(item.sid),
      },
      h('span', {
        style: {
          width: 14, height: 14, borderRadius: 4, flex: 'none',
          border: '1px solid ' + (picked ? C.t1 : '#cfd6e0'),
          background: picked ? C.t1 : '#fff',
          color: '#fff', fontSize: 10, lineHeight: '12px', textAlign: 'center',
        },
      }, picked ? '✓' : ''),
      h('span', { style: { flex: 1, minWidth: 0 } },
        h('span', {
          style: {
            display: 'block', fontSize: 12, color: C.t1,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          },
        }, item.title || item.sid.slice(0, 12)),
        h('span', { style: { display: 'block', fontSize: 10.5, color: C.t3 } },
          (item.closed ? T.closed : T.opening) + ' · ' + clockOf(item.lastAt) + (item.steps ? ' · ' + item.steps + ' 步' : '')),
      ),
      h('span', { style: { fontSize: 12, color: C.t1, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } }, cost || '—'),
      )
    }

    function Compare(props) {
      const [picked, setPicked] = useState([])
      const [result, setResult] = useState(null)
      const [error, setError] = useState(null)
      const sessions = props.sessions || []

      const toggle = useCallback((sid) => {
        setResult(null)
        setError(null)
        setPicked((current) => {
          if (current.includes(sid)) return current.filter((id) => id !== sid)
          const next = current.concat(sid)
          return next.length > 2 ? next.slice(-2) : next
        })
      }, [])

      useEffect(() => {
        if (picked.length !== 2) return undefined
        const controller = new AbortController()
        getJson('compare=' + encodeURIComponent(picked[0]) + ',' + encodeURIComponent(picked[1]), controller.signal)
          .then((data) => setResult(data))
          .catch((cause) => {
            if (cause && cause.name === 'AbortError') return
            setError(cause.message || '对比失败')
          })
        return () => controller.abort()
      }, [picked])

      const diffText = (value, unit) => {
        if (value === null || value === undefined) return '—'
        const sign = value > 0 ? '+' : ''
        return sign + (unit === 'money' ? value.toFixed(4) : value) + (unit === 'money' ? '' : '')
      }

      return h('div', { style: { padding: '10px 14px 6px' } },
        h('div', { style: { fontSize: 11.5, color: C.t3, marginBottom: 6 } },
          picked.length === 2 ? T.compareNote : T.comparePick + ' · ' + T.compareNeed.replace('{n}', String(picked.length))),
        sessions.slice(0, 12).map((item) => h(CompareRow, {
          key: item.sid, item, picked: picked.includes(item.sid), onToggle: toggle,
        })),
        error ? h('div', { style: { marginTop: 10, fontSize: 11.5, color: C.red } }, error) : null,
        result
          ? h('div', { style: { marginTop: 10, borderTop: '1px solid ' + C.hair, paddingTop: 8 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, color: C.t3 } },
              h('span', { style: { maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                result.a.title || result.a.sid.slice(0, 10)),
              h('span', { style: { maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                result.b.title || result.b.sid.slice(0, 10)),
            ),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 14, color: C.t1, fontVariantNumeric: 'tabular-nums' } },
              h('span', null, money(result.a.cost) || '—'),
              h('span', null, money(result.b.cost) || '—'),
            ),
            result.sameWorkspace
              ? null
              : h('div', { style: { marginTop: 6, fontSize: 10.5, color: C.amber } }, T.compareOtherCwd),
            (result.notes || []).map((note, index) => h('div', {
              key: 'note-' + index,
              style: {
                marginTop: 8, padding: '7px 9px', background: '#f6f8fb',
                borderLeft: '2px solid #9fb0c9', borderRadius: '0 8px 8px 0',
                fontSize: 11, lineHeight: 1.7, color: C.t2,
              },
            }, h('b', { style: { color: C.t1 } }, String(index + 1)), ' ', note.text)),
          )
          : null,
      )
    }
    // #endregion

    // #region 面板
    function Panel(props) {
      useLocaleTick()
      const [sessions, setSessions] = useState([])
      const [sid, setSid] = useState(() => pickSessionId(props))
      const [mode, setMode] = useState('timeline')
      const [filter, setFilter] = useState('all')
      const [timeline, setTimeline] = useState(null)
      const [hotspot, setHotspot] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [tick, setTick] = useState(0)
      const alive = useRef(true)

      useEffect(() => () => { alive.current = false }, [])

      // 会话列表：用于兜底选一个会话，也给对比页当候选
      useEffect(() => {
        const controller = new AbortController()
        getJson('sessions=1&limit=30', controller.signal)
          .then((data) => {
            if (!alive.current) return
            setSessions(data.sessions || [])
            setSid((current) => current || (data.sessions && data.sessions[0] && data.sessions[0].sid) || null)
          })
          .catch((cause) => {
            if (cause && cause.name === 'AbortError') return
            if (alive.current) setError(cause.message || '会话列表读取失败')
          })
        return () => controller.abort()
      }, [tick])

      // 时间轴 / 热点：按当前会话拉取
      useEffect(() => {
        if (!sid || mode === 'compare') {
          setLoading(false)
          return undefined
        }
        const controller = new AbortController()
        setLoading(true)
        setError(null)
        const query = mode === 'hotspot'
          ? 'hotspot=' + encodeURIComponent(sid)
          : 'replay=' + encodeURIComponent(sid) + '&limit=200'
        getJson(query, controller.signal)
          .then((data) => {
            if (!alive.current) return
            if (mode === 'hotspot') setHotspot(data)
            else setTimeline(data)
            setLoading(false)
          })
          .catch((cause) => {
            if (cause && cause.name === 'AbortError') return
            if (!alive.current) return
            setError(cause.message || '回放读取失败')
            setLoading(false)
          })
        return () => controller.abort()
      }, [sid, mode, tick])

      const current = sessions.find((item) => item.sid === sid) || null
      const titleOf = (current && (current.title || current.cwdName)) || (sid ? sid.slice(0, 14) : '—')

      const summaryRows = timeline && timeline.rows ? timeline.rows : []
      /**
       * 合计：优先信会话收场时写的 sum 行；没有 sum（会话还在跑）就用明细自己加。
       * 0.1.3 的教训：只认 sum 时，进行中的会话顶部永远是一个「—」，
       * 而下面每一步都明明白白标着金额——读者会以为面板坏了。
       */
      const derived = useMemo(() => {
        let amount = 0
        let known = 0
        let unknown = 0
        let saved = 0
        let savedKnown = false
        for (const row of summaryRows) {
          if (row.cost && Number.isFinite(row.cost.amount)) {
            amount += row.cost.amount
            known += 1
          } else if (row.op === 'model.call') unknown += 1
          if (Number.isFinite(row.saved)) {
            saved += row.saved
            savedKnown = true
          }
        }
        return { amount, known, unknown, saved, savedKnown }
      }, [summaryRows])

      const sumCost = useMemo(() => {
        // sum 行的金额可能是 null（未收场会话或旧口径）：不能因为对象存在就把 '—' 当成结论，
        // 有逐条金额时用逐条合计兜底。
        const sum = timeline && timeline.sum && timeline.sum.cost
        if (sum && Number.isFinite(sum.amount)) return sum
        if (derived.known > 0) {
          return { amount: derived.amount, currency: 'CNY', knownEntries: derived.known, unknownEntries: derived.unknown, derived: true }
        }
        if (current && current.cost) return current.cost
        return null
      }, [timeline, current, derived])
      const sumSaved = (() => {
        const s = timeline && timeline.sum && timeline.sum.saved
        if (s && Number.isFinite(s.amount) && s.amount > 0) return s
        if (current && current.saved && Number.isFinite(current.saved.amount) && current.saved.amount > 0) return current.saved
        return derived.savedKnown ? { amount: derived.saved, currency: 'CNY' } : null
      })()
      const stepCount = (timeline && timeline.total) || (current && current.steps) || 0
      const failCount = summaryRows.filter((row) => row.op === 'tool.call' && row.ok === false).length

      const head = h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 8px',
          borderBottom: '1px solid ' + C.hair,
        },
      },
      h('span', { style: { fontSize: 13, fontWeight: 600, color: C.t1, whiteSpace: 'nowrap' } }, T.title),
      h('span', {
        style: {
          fontSize: 11, color: C.t4, overflow: 'hidden', textOverflow: 'ellipsis',
          whiteSpace: 'nowrap', maxWidth: 170,
        },
        title: titleOf,
      }, titleOf),
      h('button', {
        type: 'button',
        onClick: () => setTick((n) => n + 1),
        style: {
          marginLeft: 'auto', border: '1px solid #d8dee7', background: '#fff',
          borderRadius: 7, padding: '3px 9px', fontSize: 11.5, color: C.t2, cursor: 'pointer',
        },
      }, T.refresh),
      )

      const tabs = h('div', {
        style: { display: 'flex', gap: 6, padding: '8px 14px 8px', borderBottom: '1px solid ' + C.hair },
      },
        Chip({ label: T.tabTimeline, on: mode === 'timeline', onClick: () => setMode('timeline') }),
        Chip({ label: T.tabHotspot, on: mode === 'hotspot', onClick: () => setMode('hotspot') }),
        Chip({ label: T.tabCompare, on: mode === 'compare', onClick: () => setMode('compare') }),
      )

      let body
      if (mode === 'compare') {
        body = h(Compare, { sessions })
      } else if (loading && !timeline && !hotspot) {
        body = h('div', { style: { padding: '16px 14px', fontSize: 11.5, color: C.t3 } }, T.loading)
      } else if (error) {
        // 「还没记录」是正常状态，不该显示成读取失败——新会话第一次打开就是这样
        const notRecorded = typeof error === 'string' && /没有找到|not found|not recorded/i.test(error)
        body = notRecorded
          ? h(Empty, { title: T.emptyTitle, body: T.emptyBody, hint: null })
          : h(Empty, { title: T.errTitle, body: error, hint: T.emptyHint })
      } else if (mode === 'timeline') {
        body = h('div', null,
          // 三张卡：花费 / 步数 / 缓存已省。原来是一串裸文本，扫读时找不到重点
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, padding: '10px 14px 0' } },
            [
              [T.kCost, money(sumCost) || '—', C.t1, null],
              [
                T.kSteps,
                String(stepCount),
                C.t1,
                failCount > 0 ? T.filterFailed + ' ' + failCount : null,
              ],
              [
                T.kSaved,
                sumSaved && Number.isFinite(sumSaved.amount) && sumSaved.amount > 0 ? money(sumSaved) : '—',
                sumSaved && Number.isFinite(sumSaved.amount) && sumSaved.amount > 0 ? C.green : C.t3,
                null,
              ],
            ].map(([label, value, color, hint], index) => h('div', {
              key: index,
              style: {
                display: 'flex', flexDirection: 'column', minHeight: 64, minWidth: 0,
                background: '#fff', border: '1px solid #e9edf3', borderRadius: 10, padding: '9px 10px',
              },
            },
            h('div', { style: { fontSize: 10.5, color: C.t3, marginBottom: 4, whiteSpace: 'nowrap' } }, label),
            h('div', {
              style: {
                fontSize: 16, fontWeight: 600, color, lineHeight: 1.2,
                fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
                overflow: 'hidden', textOverflow: 'ellipsis',
              },
            }, value),
            hint
              ? h('div', {
                style: {
                  marginTop: 'auto', paddingTop: 4, fontSize: 10, color: C.red, lineHeight: 1.45,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, hint)
              : h('div', { style: { marginTop: 'auto' } }))),
          ),
          timeline && timeline.sum && timeline.sum.cost && timeline.sum.cost.unknownEntries > 0
            ? h('div', { style: { padding: '6px 14px 0', fontSize: 10.5, color: C.amber } },
              timeline.sum.cost.unknownEntries + ' ' + T.unknownRate)
            : null,
          h('div', { style: { display: 'flex', gap: 6, padding: '8px 14px 6px' } },
            Chip({ label: T.filterAll, on: filter === 'all', onClick: () => setFilter('all') }),
            Chip({ label: T.filterCostly, on: filter === 'costly', onClick: () => setFilter('costly') }),
            Chip({ label: failCount > 0 ? T.filterFailed + ' ' + failCount : T.filterFailed, on: filter === 'failed', onClick: () => setFilter('failed') }),
          ),
          timeline && timeline.truncated
            ? h('div', { style: { margin: '0 14px 6px', fontSize: 10.5, color: C.amber } }, T.truncated)
            : null,
          h(Timeline, { rows: summaryRows, filter }),
        )
      } else {
        body = h(Hotspot, { data: hotspot })
      }

      const foot = h('div', {
        style: { padding: '8px 14px 12px', fontSize: 10.5, lineHeight: 1.65, color: C.t4 },
      }, T.privacy, h('br'), T.attribution)

      return h('div', { style: { background: C.bg, display: 'flex', flexDirection: 'column', minHeight: 0 } }, head, tabs, body, foot)
    }

    function makeTitle() {
      return function Title() {
        useLocaleTick()
        return h('span', { style: { fontSize: 12, fontWeight: 600, color: C.t1 } }, T.title)
      }
    }
    // #endregion

    function openPanel(ctx) {
      try {
        if (ctx && typeof ctx.openTab === 'function') ctx.openTab(KIND)
      } catch {
        /* 打不开 tab 不算错误：用户还能从右栏点 */
      }
    }

    /** 取服务：宿主可能用 ctx.get(name)，也可能直接挂属性。 */
    function getService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') return ctx.get(name) ?? null
        return (ctx && ctx[name]) ?? null
      } catch {
        return null
      }
    }

    /** 界面语言：宿主 locale 优先，取不到看浏览器。只有 zh / en 两档。 */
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
    function apply(ctx) {
      if (!ctx) return
      T = DICT[detectLocale(ctx)] || DICT.zh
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
            // 面板关掉就卸载：轮询随组件卸载自然停止，不留后台定时器
            keepMounted: false,
            guide: [
              {
                id: 'replay.open',
                order: 40,
                title: () => T.title,
                description: () => T.guideDesc,
              },
            ],
          }))
        } catch (error) {
          console.warn('[replay] 右栏 tab 登记失败，面板不出现（宿主其它功能不受影响）:', error)
        }
      }

      if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
        try {
          disposers.push(slots.inject('sidebar.right.pane.tab', () =>
            slots.register({ name: 'sidebar.right.pane.tab', key: ID }, Panel)))
          disposers.push(slots.inject('sidebar.right.pane.tab.title', () =>
            slots.register({ name: 'sidebar.right.pane.tab.title', key: ID }, makeTitle())))
        } catch (error) {
          console.warn('[replay] 面板正文挂载失败（只剩 tab 标题）:', error)
        }
      }

      const cleanup = () => {
        for (const dispose of disposers) {
          try {
            dispose && dispose()
          } catch {
            /* 卸载阶段异常不冒泡 */
          }
        }
        disposers = []
      }
      if (typeof ctx.effect === 'function') ctx.effect(() => cleanup)
      else if (typeof ctx.on === 'function') ctx.on('dispose', cleanup)
    }

    return {
      inject: ['sidebarRightTabs'],
      apply,
      __test: { money, tokens, duration, clockOf, coordsOf, opLabel, measText, pickSessionId, detectLocale, hostLocaleId, pickLocale, DICT, apply },
    }
  },
})
