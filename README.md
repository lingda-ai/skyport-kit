# 空港套件 Skyport Kit

DSH（DeepSeek Harness）机器侧单机面板合集。装在每台机器的 DSH 上，在没有中心服务的情况下
也能看见"这台机器花了多少钱、每一步花在哪、还剩多少额度、最近有没有备份"。

本仓是 **6 个包的合仓（monorepo）**，2026-11-30 由 6 个独立仓合并而来，历史以 subtree 方式保留。
对外包名与 npm 发布方式不变。

| 目录 | 包 | 中文名 | 职责 |
|---|---|---|---|
| `packages/tower` | `dsh-plugin-tower` | 塔台 | 会话/机器总览 |
| `packages/ledger` | `@lingda-ai/dsh-plugin-ledger` | 账本 | 成本记账（会话/日/月） |
| `packages/replay` | `@lingda-ai/dsh-plugin-replay` | 黑匣子 | 单会话遥测：逐步、缓存、归因 |
| `packages/quota` | `@lingda-ai/dsh-plugin-quota` | 航油 | 本地额度与告警 |
| `packages/vault` | `@lingda-ai/dsh-plugin-vault` | 机库 | 备份与恢复 |
| `packages/skyport` | `@lingda-ai/dsh-plugin-skyport` | 空港 | 把上面几块拼成一屏（壳） |

## 关系

- 这里是**数据面**：单机、离线可用、无租户无身份
- 控制面是另一个东西：灵港 LingPort（`linzhengtong/lingda-ai` 里的 `extensions/agentops`，闭源商业应用）
- 两边不通代码，靠 `@lingda-ai/dsh-plugin-hublink` 走 DSH 的 `sessionTelemetry` seam 上报

## 为什么合仓

分仓时契约一变就没人替对手方报错：`replay` provide 的键叫 `list`，`skyport` 只认 `listSessions`，
真机上把"已安装"读成"未安装"（0.1.0 事故）。合仓后 `test/contract.test.mjs` 在 CI 里替他们互相看着。

## 开发

```bash
pnpm install
pnpm test                 # 各包 node:test
node --test test/contract.test.mjs   # 跨包契约
pnpm changeset            # 版本与发布
```

## 许可

Apache-2.0（各包 LICENSE 为官方全文，版权与归属见各包 NOTICE）。
商标、品牌与 `lingport.lingda-ai.com` 上的服务不随代码授权。
