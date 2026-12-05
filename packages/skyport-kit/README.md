# 空港套件 Skyport Kit（元包）

`@lingda-ai/dsh-plugin-skyport-kit` 是一个 **bundle 包**：装它一个，五个面板一起上。

| 面板 | 包 | 看什么 |
|---|---|---|
| 空港 Skyport | `@lingda-ai/dsh-plugin-skyport` | 今天这台机器怎么样（一屏结论） |
| 黑匣子 Black Box | `@lingda-ai/dsh-plugin-replay` | 单会话逐步花了多少、缓存省了多少 |
| 航油 Fuel | `@lingda-ai/dsh-plugin-quota` | 本周期还剩多少额度、到线怎么处理 |
| 机库 Hangar | `@lingda-ai/dsh-plugin-vault` | 最近备份、当前配置与哪份快照不同 |
| 账本 Ledger | `@lingda-ai/dsh-plugin-ledger` | 会话/日/月成本记账与快照 |

## 安装（一条命令）

```bash
dsh plugin --profile web add @lingda-ai/dsh-plugin-skyport-kit
```

然后正常启动 DSH（web profile 直接用 `dsh --profile <名字> --no-open --port <端口>`），
右栏默认是收起的，点右上角「打开右侧边栏」，再从「新标签页」里选中对应面板。

## 也可以只装一个

元包只是省事；想单独用某一块，直接装那个包即可：

```bash
dsh plugin add @lingda-ai/dsh-plugin-skyport
```

## 兼容性

面板实测于 DSH `0.2.2-rc.5` + Node 24.22（右栏 tab 全部注册、面板渲染正常）。
DSH `0.1.x` 未验证（本机宿主客户端包装不齐，属环境问题）。Node 口径见各包 `engines`，
DSH 0.2.x 本体要求 Node ≥ 24.9，以其声明为准。

## 语言

跟随宿主界面语言（宿主设置里切语言，面板即时跟着切），只维护中英两本字典，
其它语种回落英文；全判不出来时兜底中文。账本（ledger）目前只有中文文案。

## 许可

Apache-2.0，全文见 `LICENSE`。源码在同仓 `packages/*`；本包只提供 bundle 装配，不含业务代码。

## 收录

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.
