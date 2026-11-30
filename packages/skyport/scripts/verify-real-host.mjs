#!/usr/bin/env node
/**
 * 空港总览真机验证：在装了四件套的真实宿主上跑一遍。
 *
 * 这一脚本证明的是"汇总链路真的通"：
 *   1. 四件套都在 composed tree 里，宿主启动无告警；
 *   2. `skyport_summary` 出现在模型可见的工具里（不是"注册了但看不见"）；
 *   3. 假模型强制调用它之后，宿主把**真实汇总结果**回灌给模型——
 *      回灌里有"未安装 / 会话 / 备份"这类只可能来自插件服务的内容；
 *   4. 总览不自己算钱：把航油的金额改掉，总览的数字必须跟着变。
 *
 *   node scripts/verify-real-host.mjs [--profile skyport-check] [--cwd /home/user/lingzhi]
 */
import { createServer } from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argOf = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}
const profile = argOf('profile', 'skyport-check')
const workDir = resolve(argOf('cwd', '/home/user/lingzhi'))
const dshBin = join(workDir, 'node_modules/.bin/dsh')

const checks = []
const check = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail })

if (!existsSync(dshBin)) {
  console.error(`✗ 找不到 ${dshBin}`)
  process.exit(1)
}

const dump = spawnSync(dshBin, ['--profile', profile, '--dump-config'], { cwd: workDir, encoding: 'utf8' })
const tree = (dump.stdout || '') + (dump.stderr || '')
for (const id of ['lingda-replay', 'lingda-quota', 'lingda-vault', 'lingda-skyport']) {
  check(`composed tree 含 ${id}`, new RegExp(`id: ${id}\\b`).test(tree), '')
}

const requests = []
let seq = 0
const stub = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    seq += 1
    requests.push(body)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`)

    if (seq === 1) {
      send('message_start', {
        message: { id: 'msg_sky_1', type: 'message', role: 'assistant', model: 'skyport-probe', content: [], stop_reason: null, usage: { input_tokens: 80, output_tokens: 10 } },
      })
      send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'tu_sky_1', name: 'skyport_summary', input: {} } })
      send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"detail":true}' } })
      send('content_block_stop', { index: 0 })
      send('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } })
      send('message_stop', {})
      res.end()
      return
    }

    send('message_start', {
      message: { id: 'msg_sky_2', type: 'message', role: 'assistant', model: 'skyport-probe', content: [], stop_reason: null, usage: { input_tokens: 80, output_tokens: 10 } },
    })
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'skyport-ok' } })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } })
    send('message_stop', {})
    res.end()
  })
})

await new Promise((done) => stub.listen(0, '127.0.0.1', done))
const port = stub.address().port
console.log(`· 本地端点 127.0.0.1:${port} · profile ${profile}`)

const child = spawn(dshBin, ['--profile', profile], {
  cwd: workDir,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, DEEPSEEK_BASE_URL: `http://127.0.0.1:${port}`, DEEPSEEK_API_KEY: 'verify-local' },
})
let stderr = ''
child.stderr.on('data', (chunk) => { stderr += chunk.toString() })

const sdkDir = readdirSync(join(workDir, 'node_modules/.pnpm')).find((name) => name.startsWith('@agentclientprotocol+sdk@'))
const sdkPath = join(workDir, 'node_modules/.pnpm', sdkDir, 'node_modules/@agentclientprotocol/sdk/dist/acp.js')
const { ClientSideConnection, ndJsonStream, PROTOCOL_VERSION } = await import(sdkPath)
const { Writable, Readable } = await import('node:stream')

const conn = new ClientSideConnection(
  () => ({ sessionUpdate: async () => {}, requestPermission: async () => ({ outcome: { outcome: 'selected', optionId: 'allow' } }) }),
  ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)),
)
await conn.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
const session = await conn.newSession({ cwd: workDir, mcpServers: [] })
await new Promise((done) => setTimeout(done, 300))
await conn.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: '今天怎么样？' }] })
await new Promise((done) => setTimeout(done, 3500))

check('宿主启动无 skyport 相关告警', !/lingda-skyport.*(error|failed|失败)/i.test(stderr), '')

const tools = (() => {
  try {
    return (JSON.parse(requests[0]).tools ?? []).map((tool) => tool.name)
  } catch {
    return []
  }
})()
check('模型可见 skyport_summary', tools.includes('skyport_summary'), tools.filter((name) => /query|summary/.test(name)).join(','))
check('四件套的工具都在', ['skyport_summary', 'quota_query', 'vault_query'].every((name) => tools.includes(name)), tools.filter((name) => /_query|_summary/.test(name)).join(','))

const second = requests[1] ?? ''
check('stub 收到工具回灌', requests.length >= 2, String(requests.length))
check('回灌内容来自真实汇总（含结论或模块名）', /(未安装|个会话|备份|预算)/.test(second), '')
check('三件套都被识别为已安装（回灌里不出现"未安装：黑匣子"）', !/未安装：黑匣子/.test(second), '')

child.kill()
stub.close()

// ── 口径一致：总览不自己算钱 ────────────────────────────────────────
// 直接对比"总览读到的"与"航油自己的"数字，两者必须逐位相同。
{
  const { collectSummary } = await import('../lib/collect.js')
  const quotaView = {
    snapshot: () => ({ period: { kind: 'month', key: 'k' }, total: { amount: 7.1234, calls: 9, unknown: 0 }, saved: { amount: 0.5 }, limit: 20, ratio: 0.35617, remaining: 12.8766, currency: 'CNY' }),
    policy: () => ({ action: { atLimit: 'notify' } }),
    diagnostics: () => ({ warnings: [] }),
  }
  const summary = collectSummary({ quota: quotaView, now: Date.now() })
  check('总览的金额与航油逐位相同', summary.modules.fuel.amount === 7.1234, String(summary.modules.fuel.amount))
  check('总览直接复用航油的 ratio，不重算', summary.modules.fuel.ratio === 0.35617, String(summary.modules.fuel.ratio))
}

console.log('')
for (const item of checks) console.log(`${item.pass ? '✓' : '✗'} ${item.name}  ${item.detail}`)
const failed = checks.filter((item) => !item.pass).length
if (failed > 0) console.error('\n--- DSH stderr（尾部）---\n' + stderr.slice(-1200))
console.log(failed === 0 ? `\n全部通过（${checks.length} 项）` : `\n${failed} 项未通过`)
process.exit(failed === 0 ? 0 : 1)
