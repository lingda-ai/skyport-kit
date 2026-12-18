# 空港套件 Skyport Kit

DSH（DeepSeek Harness）机器侧单机面板合集。装在每台机器的 DSH 上，在没有中心服务的情况下
也能看见"这台机器花了多少钱、每一步花在哪、还剩多少额度、最近有没有备份"。

本仓最初是 6 个包的合仓（monorepo，2026-11-30 由 6 个独立仓合并而来）。
自 **2026-12-18** 起源码归口改回各自独立仓：本仓现在只维护元包 `@lingda-ai/dsh-plugin-skyport-kit`（`packages/skyport-kit`），
其余六个包的源码、Issue、测试与发版都在各自仓库进行（见下方「源码归属」）。对外包名与 npm 发布方式不变。

| 目录 | 包 | 中文名 | 职责 |
|---|---|---|---|
| `packages/tower` | `dsh-plugin-tower` | 塔台 | 会话/机器总览 |
| `packages/ledger` | `@lingda-ai/dsh-plugin-ledger` | 账本 | 成本记账（会话/日/月） |
| `packages/replay` | `@lingda-ai/dsh-plugin-replay` | 黑匣子 | 单会话遥测：逐步、缓存、归因 |
| `packages/quota` | `@lingda-ai/dsh-plugin-quota` | 航油 | 本地额度与告警 |
| `packages/vault` | `@lingda-ai/dsh-plugin-vault` | 机库 | 备份与恢复 |
| `packages/skyport` | `@lingda-ai/dsh-plugin-skyport` | 空港 | 把上面几块拼成一屏（壳） |
| `packages/skyport-kit` | `@lingda-ai/dsh-plugin-skyport-kit` | 元包 | 一条命令装齐五个面板（bundle，不含业务代码） |

## 源码归属（2026-12-18 起）

| 包 | 源码所在 | 本仓 `packages/*` 下的目录 |
|---|---|---|
| `@lingda-ai/dsh-plugin-skyport-kit`（元包） | **本仓** `packages/skyport-kit` | 现行代码，在这里维护和发版 |
| `dsh-plugin-tower` | [lingda-ai/dsh-plugin-tower](https://github.com/lingda-ai/dsh-plugin-tower) | 旧快照，不再更新 |
| `@lingda-ai/dsh-plugin-ledger` | [lingda-ai/dsh-plugin-ledger](https://github.com/lingda-ai/dsh-plugin-ledger) | 旧快照，不再更新 |
| `@lingda-ai/dsh-plugin-replay` | [lingda-ai/dsh-plugin-replay](https://github.com/lingda-ai/dsh-plugin-replay) | 旧快照，不再更新 |
| `@lingda-ai/dsh-plugin-quota` | [lingda-ai/dsh-plugin-quota](https://github.com/lingda-ai/dsh-plugin-quota) | 旧快照，不再更新 |
| `@lingda-ai/dsh-plugin-vault` | [lingda-ai/dsh-plugin-vault](https://github.com/lingda-ai/dsh-plugin-vault) | 旧快照，不再更新 |
| `@lingda-ai/dsh-plugin-skyport` | [lingda-ai/dsh-plugin-skyport](https://github.com/lingda-ai/dsh-plugin-skyport) | 旧快照，不再更新 |

原来的 `mirror.yml`（把 `packages/*` 同步到六个独立仓）已删除：六个独立仓早已是事实上的源码仓（版本领先合仓 4~8 个 patch，且带有合仓没有的 locale/icon 等文件），再同步会把旧代码推回单仓、覆盖已发布版本。以后改哪个面板包就去对应单仓，不要改本仓的旧快照。

## 装完长什么样

右栏展开后是这五个入口：

![五个面板入口](https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-rail.png)

<table>
<tr>
<td width="50%"><img src="https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-ledger.png" width="360"><br><sub>账本：2 次调用 ¥0.0124，缓存命中 50%，省下 ¥0.0115</sub></td>
<td width="50%"><img src="https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-skyport.png" width="360"><br><sub>空港：今日 5 个会话、¥0.0124、预算用掉 0.2%</sub></td>
</tr>
<tr>
<td><img src="https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-fuel.png" width="360"><br><sub>航油：¥0.0488 / ¥20.00，到线降级 v4-flash</sub></td>
<td><img src="https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-blackbox.png" width="360"><br><sub>黑匣子：逐步成本，最贵一步 ¥0.0119</sub></td>
</tr>
<tr>
<td><img src="https://cdn.jsdelivr.net/gh/lingda-ai/skyport-kit@main/docs/assets/panel-hangar.png" width="360"><br><sub>机库：54 文件 / 71.1KB 快照，附带回滚命令</sub></td>
<td><b>实测记录</b><br><br>以上截图来自一次真实安装：DeepSeek Harness 0.2.3-alpha.3 的 web profile，元包 0.1.1，模型 DeepSeek-V4.1-Flash。安装步骤、验证结论与四个坑见 <a href="https://github.com/lingda-ai/dsh-desktop/blob/main/docs/verified-install.md">dsh-desktop/docs/verified-install.md</a>。</td>
</tr>
</table>

## 安装（一条命令）

```bash
dsh plugin add @lingda-ai/dsh-plugin-skyport-kit
```

这是 bundle 元包：它会一并装上五个面板并把五行一起激活，不用逐个 `plugin add`。
装完正常启动 profile，右栏默认收起，点「打开右侧边栏」→「新标签页」，或在「开始」页的卡片里直接点「空港 / 黑匣子 / 航油 / 机库 / 账本」。

想只装某一块，直接装对应包即可（每个包自己也有 `cordis.patch.yml`）。

## 关系

- 这里是**数据面**：单机、离线可用、无租户无身份
- 控制面是另一个东西：灵港 LingPort（`linzhengtong/lingda-ai` 里的 `extensions/agentops`，闭源商业应用）
- 两边不通代码，靠 `@lingda-ai/dsh-plugin-hublink` 走 DSH 的 `sessionTelemetry` seam 上报

## 为什么合仓

分仓时契约一变就没人替对手方报错：`replay` provide 的键叫 `list`，`skyport` 只认 `listSessions`，
真机上把"已安装"读成"未安装"（0.1.0 事故）。合仓后 `test/contract.test.mjs` 在 CI 里替他们互相看着。

## 兼容性（实测，不是"应该能跑"）

| 宿主 | 结果 | 说明 |
|---|---|---|
| DSH `0.2.2-rc.5` + Node 24.22 | ✅ 五个面板实测通过 | `kit22` profile，右栏 tab 全部注册、面板渲染、读本机端点正常 |
| DSH `0.1.7-rc.2` | ⚠️ 未验证 | 本机装不齐宿主客户端包（`dsh-client-ui-dockkit` 等 dependencies 为空、lib 直接 import `.module.css`），是环境问题不是插件问题 |
| DSH `0.2.x` 其它 rc | 未逐版本验证 | 客户端契约按 `dsh-client-ui-sidebar-files/lib/client.js` 对齐，同大版本应可用 |

Node：各包 `engines` 写 `>= 22.6`（插件自身代码要求），而 **DSH 0.2.x 本体要求 Node ≥ 24.9**，实际以 `dsh` 的声明为准。

塔台（tower）是例外：它是独立 app bundle、自带 `webServer`，与 0.2.x 的 web profile 同开会顶掉启动流程（实测卡 `Waiting for services`），**暂未适配 0.2.x**。

## 语言策略（跟随宿主，中文兜底）

面板文案跟随 DSH 宿主的界面语言，顺序是：显式覆盖（`localStorage.dsh.locale`）→ 宿主 `ctx.locale` 快照 →
`<html lang>` → `navigator.language` → 中文兜底。宿主在设置里切语言，面板会直接重算并重渲染，不用重开页面。

其它语种一律回落英文（只维护 zh / en 两本字典）。服务端拼的那句总结（`?summary=1&lang=`）同样按语言返回，
否则英文宿主上会出现"英文标签 + 中文正文"的混排。

例外：账本（ledger）目前只有中文文案，尚未接入宿主 locale。

## 发布元数据为什么指回单仓

各包 `package.json` 的 `repository` 指向**对外的单仓**（`lingda-ai/dsh-plugin-*`），不是本合仓，这是刻意的：

DSH 插件市场（dsh-plugin.org）在把 npm 包绑定到仓库时，只认 `repository.url` 精确等于
`github.com/<owner>/<repo>`，多一段路径就不匹配、`directory` 字段完全不读
（见 `dsh-plugin-hub` 的 `npm-resolve.ts` → `githubRepoOf()`）。指向合仓会导致包只能从 git 装，
进不了市场的一键安装。

例外是元包 `@lingda-ai/dsh-plugin-skyport-kit`：它本身没有业务代码，只有 `cordis.patch.yml` 装配表，
所以 `repository` 老实指回本合仓（`lingda-ai/skyport-kit`），不做单仓映射。

所以：元包在本仓维护和发布；六个面板包在各自独立仓维护和发布，`repository` 始终指回对应的独立仓，市场才能完成绑定。

## 开发

```bash
# 以下只对元包（packages/skyport-kit）与本仓 CI 适用
pnpm install
node --test test/contract.test.mjs   # 元包与依赖声明的契约校验（CI 运行）
pnpm -r --if-present test            # 各包现有测试；旧快照目录仅供参考
```

六个面板包的开发、测试与发版请到各自独立仓进行。

## 收录授权

本仓及其下的插件按 [dsh-plugin.org](https://dsh-plugin.org/) 的要求提交收录：仓库公开、带 `dsh-plugin` topic、
README 含本授权声明、包内 `package.json` 带名称与版本。

授权 [dsh-plugin.org](https://dsh-plugin.org/) 展示、索引与分发本仓发布的插件包元数据（名称、版本、描述、README）。

## 用户群

装不上、想聊两句、要内测，都从这里进。

- 微信搜一搜公众号 **「林正深研」**（ID `linzhengview`），关注后回复 **「群」** 拿入群方式。公众号码是静态码，不会过期。
- 用法问题请开 [Discussions](https://github.com/lingda-ai/dsh-desktop/discussions)，答案能被搜到。

<img src="https://cdn.jsdelivr.net/gh/lingda-ai/dsh-desktop@main/docs/assets/wechat-official-account.png" width="200" alt="林正深研 公众号">

## 许可

Apache-2.0（各包 LICENSE 为官方全文，版权与归属见各包 NOTICE）。
商标、品牌与 `lingport.lingda-ai.com` 上的服务不随代码授权。
