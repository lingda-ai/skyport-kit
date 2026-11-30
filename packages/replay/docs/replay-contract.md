# 回放数据契约 v1（供其它插件与工具只读消费）

文件：`~/.dsh/ops/replay/<safeSessionId>.jsonl`，一行一个 JSON 对象，追加写。
`v: 1`，**只增字段、不删字段**；破坏性变更会提升 `v`。

## 三种行

| `t` | 含义 | 何时写 |
|---|---|---|
| `span` | 一步 | 事件到达并入队后，500ms 内合并落盘 |
| `sum` | 会话合计 | 会话结束（`session/disposed`）时写一条，文件末尾 |
| `trunc` | 截断标记 | 单文件达到 8MB 上限时写一次，之后不再追加 |

## span 行

```jsonc
{
  "v": 1,
  "t": "span",
  "sid": "session-bc835d33",
  "at": 1795243411871,          // 毫秒时间戳
  "turn": 16,                   // 无轮次概念的全局事件可缺省
  "step": 14,
  "op": "model.call",           // model.call | tool.call | compaction | aggr
  "model": "deepseek-v4-flash", // 仅 model.call
  "tool": "read_file",          // 仅 tool.call；白名单外为 "tool#a1b2c3"
  "driver": "read_file",        // 仅 model.call：上一步谁的结果推动了这次调用
  "meas": [{ "unit": "token.input", "value": 2288 }],
  "cost": { "amount": 0.0126, "currency": "CNY" },   // 算不出时为 null
  "costReason": null,           // "no-rate" | "usage-incomplete" | "no-usage"
  "saved": 0.0039,              // 缓存命中的相对节省（同费率口径）；不可算为 null
  "durMs": 1820,                // 仅 tool.call：call → result 的耗时；结果未回为 null
  "ok": true,                   // 仅 tool.call：成败；结果未回为 null
  "errCode": null,              // 只存错误码，绝不存 message
  "eid": "9f3c1a7b2d4e5f60",    // 幂等键
  "aggr": 10                    // 仅 op="aggr"：被合并的原始条数
}
```

`op="aggr"` 表示"早期明细已被折叠"：超过 2000 步后每 10 步合成一行，
`cost` 与 `meas` 为这 10 步之和。读到 `aggr` 的消费方应显示"已折叠 N 步"，
而不是把它当成一步。

## sum 行

```jsonc
{
  "v": 1, "t": "sum", "sid": "session-…",
  "at": 1795243875205,
  "title": "右侧栏插件整改",
  "cwdName": "dsh-plugin-tower",
  "startedAt": 1795239000000, "endedAt": 1795243875205,
  "turns": 18, "steps": 138, "calls": 141, "failures": 2,
  "cost": { "amount": 1.6538, "currency": "CNY", "knownEntries": 138, "unknownEntries": 0 },
  "saved": { "amount": 65.07, "currency": "CNY" },
  "tokens": { "input": 55953, "output": 135001, "cacheRead": 66393600, "cacheWrite": 0 },
  "topDrivers": [{ "key": "read_file", "amount": 0.42, "calls": null }],
  "outcome": "completed",        // completed | failed
  "eventsSeen": 412, "eventsDeduped": 0,
  "truncated": false,
  "redact": "v1"
}
```

## 消费方约定

1. **只读**：不写这个目录、不 import 本包。文件不在或 `v !== 1` 就当"没有这个能力"，
   不要当成 0 或把错误抛给用户。
2. **金额不可加总跨口径**：`cost.amount` 只包含已知费率的条目；
   `cost.unknownEntries > 0` 时，展示必须带"其中 N 条费率未知"，否则读者会以为合计就是全部。
3. **`cost: null` 不等于 0**：它是"算不出来"。不要用同类均值补，也不要在图上当 0 画。
4. **`aggr` 不是一步**：占比、单步均价这类指标要按 `aggr` 的 `aggr` 字段还原权重。
5. **`ok: null` 是"结果未知"**：会话被中断时会出现，不要算作成功，也不要算作失败。
6. **不要把 `tool#xxxxxx` 还原**：它是被刻意哈希的私有工具名，原值不在文件里。

## 稳定性

- 新增字段只追加，语义不变。
- `saved`、`driver`、`aggr` 为 0.1.0 起就有的字段；更早的版本不存在该文件格式。
- 已知取舍：`sum` 只在会话正常结束时写。进程被强杀时会话只有 `span` 没有 `sum`，
  消费方应据此显示"进行中/未收场"，而不是"数据缺失"。
