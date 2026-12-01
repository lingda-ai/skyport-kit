/**
 * 空港总览：三件套的驾驶舱。
 *
 * 它自己不采集任何数据——只消费另外三个插件 `provide` 出来的只读服务：
 *   replay.listSessions()   → 会话与花费
 *   quota.snapshot()        → 周期预算
 *   vault.list()            → 备份
 *
 * 任何一个没装，总览照样能开，只是对应的卡片显示"未安装"。
 * 这比"要求三件套都装"更符合真实使用：大多数人会先装一件。
 */
import { collectSummary } from './lib/collect.js'
import { createApi, handleRequest, API_PREFIX } from './lib/route.js'
import { createSkyportTool } from './lib/tool.js'

export const name = '@lingda-ai/dsh-plugin-skyport'
export const inject = []

export function apply(ctx, config = {}) {
  const services = { replay: null, quota: null, vault: null }
  const now = config.now ?? (() => Date.now())

  const bind = (serviceName, key) => {
    const take = (inner) => {
      try {
        const value = inner[serviceName] ?? (typeof inner.get === 'function' ? inner.get(serviceName) : null)
        if (value) services[key] = value
      } catch {
        /* 服务存在但取不到：按未安装处理，不让总览整体失败 */
      }
    }
    if (typeof ctx.inject === 'function') {
      try {
        ctx.inject([serviceName], take)
      } catch {
        /* 服务不存在：保持未安装状态 */
      }
      return
    }
    try {
      take(ctx)
    } catch {
      /* 老宿主：降级为未安装 */
    }
  }

  bind('replay', 'replay')
  bind('quota', 'quota')
  bind('vault', 'vault')

  const collect = (at, lang) => collectSummary({ ...services, now: at, lang })
  const api = createApi({ collect, now })
  const route = {
    kind: 'prefix',
    path: API_PREFIX,
    handler: (req, res) => handleRequest(api, req, res),
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (inner) => {
      const webServer = inner.webServer ?? (typeof inner.get === 'function' ? inner.get('webServer') : null)
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof inner.effect === 'function') inner.effect(() => webServer.register(route))
      else webServer.register(route)
    })
  }

  const tool = createSkyportTool({ collect })
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (inner) => {
      const registry = inner.tools ?? (typeof inner.get === 'function' ? inner.get('tools') : null)
      if (registry && typeof registry.register === 'function') registry.register(tool)
    })
  }

  return {
    summary: () => collect(now()),
    diagnostics: () => ({ installed: Object.entries(services).filter(([, value]) => value).map(([key]) => key) }),
  }
}
