# 空港套件 Skyport Kit（无 scope 安装名）

> 这是 `dsh-plugin-skyport-kit` 这个无 scope 包名的**预留 / 别名包**，只做安装转发；实际源码、Issue 与发版都在 [@lingda-ai/dsh-plugin-skyport-kit](https://github.com/lingda-ai/dsh-plugin-skyport-kit) 对应的 scoped 主包。

安装本包会自动拉取 `@lingda-ai/dsh-plugin-skyport-kit` 并在 DSH 中挂载同一个插件。两者是同一份实现，**二选一安装即可，不要同时装**：同时装会出现两个同名插件条目。

```bash
dsh plugin --profile web add dsh-plugin-skyport-kit
```

源码与文档以主包 `@lingda-ai/dsh-plugin-skyport-kit` 为准；本包版本跟随其对应当前版本（依赖使用 `^` 范围）。
