#!/usr/bin/env node
/**
 * 真机验证：在**没有真实模型凭据**的机器上，跑通
 * 采集 → 投影 → 计价 → 落盘 → 读回 全链路。
 *
 * 做法：宿主 llm 端点可配（$DEEPSEEK_BASE_URL），本脚本起一个本地 Messages 兼容端点
 * 返回**固定 usage**，让 DSH 真发一次请求，然后读回放文件逐项核对。
 *
 * 诚实边界（必读）：
 *   - 模型是假的（固定文本），token 数是脚本给的固定值；
 *   - 它证明的是"链路 + 投影 + 计价 + 落盘对"，不证明模型跑得好；
 *   - 没有工具调用，所以 tool.call 行不在本次断言范围内（由离线测试覆盖）。
 *
 * 用法：
 *   node scripts/verify-real-host.mjs [--profile replay-check] [--cwd /home/user/lingzhi]
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const profile = argOf('profile', 'replay-check')
const workDir = resolve(argOf('cwd', '/home/user/lingzhi'))
const dshBin = join(workDir, 'node_modules/.bin/dsh')

// 固定 usage：输入 1000 / 缓存命中 4000 / 输出 200
const USAGE = { input: 1000, cacheRead: 4000, output: 200 }
const EXPECTED = USAGE.input * 1e-6 + USAGE.cacheRead * 0.02e-6 + USAGE.output * 2e-6
const EXPECTED_SAVED = USAGE.cacheRead * (1e-6 - 0.02e-6)
const PROMPT_TEXT = 'replay-verify-token-绝不落盘'

if (!existsSync(dshBin)) {
  console.error(`✗ 找不到 ${dshBin}（--cwd 指向含 DSH 的目录）`)
  process.exit(1)
}

let seq = 0
const stub = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    seq += 1
    const parsed = (() => {
      try { return JSON.parse(body) } catch { return {} }
    })()
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`)
    send('message_start', {
      message: {
        id: `msg_verify_${seq}`,
        type: 'message',
        role: 'assistant',
        model: parsed.model ?? 'deepseek-v4-flash',
        content: [],
        stop_reason: null,
        usage: {
          input_tokens: USAGE.input,
          cache_read_input_tokens: USAGE.cacheRead,
          cache_creation_input_tokens: 0,
        },
      },
    })
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'verify-ok' } })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: USAGE.output } })
    send('message_stop', {})
    res.end()
  })
})

await new Promise((done) => stub.listen(0, '127.0.0.1', done))
const port = stub.address().port
console.log(`· 本地端点 127.0.0.1:${port}`)

const child = spawn(dshBin, ['--profile', profile], {
  cwd: workDir,
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, DEEPSEEK_BASE_URL: `http://127.0.0.1:${port}`, DEEPSEEK_API_KEY: 'verify-local' },
})
let stderr = ''
child.stderr.on('data', (chunk) => { stderr += chunk.toString() })

const sdkDir = readdirSync(join(workDir, 'node_modules/.pnpm')).find((name) => name.startsWith('@agentclientprotocol+sdk@'))
if (!sdkDir) {
  console.error('✗ 找不到 @agentclientprotocol/sdk')
  child.kill(); stub.close(); process.exit(1)
}
const sdkPath = join(workDir, 'node_modules/.pnpm', sdkDir, 'node_modules/@agentclientprotocol/sdk/dist/acp.js')
const { ClientSideConnection, ndJsonStream, PROTOCOL_VERSION } = await import(sdkPath)
const { Writable, Readable } = await import('node:stream')

const conn = new ClientSideConnection(
  () => ({ sessionUpdate: async () => {}, requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }) }),
  ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)),
)
await conn.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
const session = await conn.newSession({ cwd: workDir, mcpServers: [] })
await new Promise((done) => setTimeout(done, 300))
await conn.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: PROMPT_TEXT }] })
// 落盘 500ms 合并写，给 3 秒足够
await new Promise((done) => setTimeout(done, 3000))

const dir = join(homedir(), '.dsh', 'ops', 'replay')
const checks = []
const check = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail })

check('插件加载无告警', !/lingda-replay.*(error|失败)/i.test(stderr), stderr.includes('lingda-replay') ? 'stderr 提及插件' : '')
check('回放目录已创建', existsSync(dir), dir)

let file = null
let rows = []
if (existsSync(dir)) {
  const files = readdirSync(dir).filter((name) => name.endsWith('.jsonl'))
  file = files.find((name) => name.includes(session.sessionId.replace(/[^A-Za-z0-9._-]/g, '_'))) ?? files[0] ?? null
  if (file) {
    const text = readFileSync(join(dir, file), 'utf8')
    rows = text.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
    check('回放文件已落盘', true, file)
    check('含 model.call 行', rows.some((row) => row.op === 'model.call'), '共 ' + rows.length + ' 行')
    const model = rows.find((row) => row.op === 'model.call')
    check('金额与手算一致', model && model.cost && Math.abs(model.cost.amount - EXPECTED) < 1e-9,
      model && model.cost ? `${model.cost.amount} ≈ ${EXPECTED.toFixed(6)}` : '无金额')
    check('缓存节省可算', model && Number.isFinite(model.saved) && Math.abs(model.saved - EXPECTED_SAVED) < 1e-9,
      model ? String(model.saved) : '—')
    check('turn/step 已带上', model && model.turn !== undefined && model.step !== undefined,
      model ? `T${model.turn}·S${model.step}` : '—')
    check('模型名已识别', model && typeof model.model === 'string' && model.model.length > 0, model ? model.model : '—')
    check('prompt 文本未落盘', !text.includes('replay-verify-token'), '')
    check('无绝对路径泄漏', !text.includes(workDir), '')
  } else {
    check('回放文件已落盘', false, '目录现有：' + (files.join(', ') || '空'))
  }
} else {
  check('回放文件已落盘', false, '目录不存在')
}

child.kill()
stub.close()

console.log('')
for (const item of checks) console.log(`${item.pass ? '✓' : '✗'} ${item.name}  ${item.detail}`)
const failed = checks.filter((item) => !item.pass).length
if (failed > 0) {
  console.error('\n--- DSH stderr（尾部）---\n' + stderr.slice(-1500))
}
console.log(failed === 0 ? '\n全部通过（模型为本地固定端点）' : `\n${failed} 项未通过`)
process.exit(failed === 0 ? 0 : 1)
