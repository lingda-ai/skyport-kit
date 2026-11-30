/**
 * 隐私门禁：这是本包最重要的一组断言。
 *
 * 传一整套"什么脏东西都有"的事件进去，然后读**落盘原文**，
 * 逐个确认密钥、路径、对话文本、工具参数、错误 message 都不在文件里。
 *
 * 如果这组测试失败，功能做得再好也不该发版。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProjector } from '../lib/projector.js'
import { loadRates } from '../lib/rates.js'
import { createReplayStore } from '../lib/store.js'

// 假凭据在运行时拼出来：形态与真令牌一致（红action 正则要能命中），
// 但字面量不出现在源码里——否则仓库会被推送保护判为"提交了密钥"，
// 而这里本来就只是在测"任何形似令牌的东西都不许落盘"。
const FAKE_NPM = ['npm', '_', 'X'.repeat(36)].join('')
const FAKE_GH = ['ghp', '_', 'Y'.repeat(36)].join('')

const SECRETS = [
  ['sk', 'live', 'ABCDEFGH12345678'].join('-'),
  FAKE_NPM,
  FAKE_GH,
  '/home/user/secret-project/src/pay.ts',
  'SELECT * FROM customers WHERE phone = 13800001111',
  'const token = "should-not-leak"',
  'failed at /var/app/internal/handler.ts:42',
]

function run() {
  const dir = mkdtempSync(join(tmpdir(), 'replay-privacy-'))
  const store = createReplayStore({ dir, flushMs: 0 })
  const projector = createProjector({ rates: loadRates({ pricingPath: null }), now: () => 1000 })

  const events = [
    // 用户消息里带密钥与 SQL —— 事件是能收到的，但绝不该落盘
    { type: 'user/message', time: 1000, data: { turn: 1, text: `用这个 key ${SECRETS[0]} 查 ${SECRETS[4]}` } },
    // 工具调用参数里带绝对路径与代码
    { type: 'tool/call', time: 1100, data: { turn: 1, step: 1, callId: 'c1', name: 'read_file', arguments: { path: SECRETS[3], snippet: SECRETS[5] } } },
    { type: 'tool/result', time: 1200, data: { turn: 1, step: 1, callId: 'c1', content: SECRETS[5] } },
    // 工具失败 message 带路径
    { type: 'tool/call', time: 1300, data: { turn: 1, step: 2, callId: 'c2', name: 'run_tests' } },
    { type: 'tool/result', time: 1400, data: { turn: 1, step: 2, callId: 'c2', error: { code: 'E2E_TIMEOUT', message: SECRETS[6] } } },
    // 模型事件：message 里塞满文本，usages 里也有可疑字符串
    {
      type: 'assistant/message', time: 1500,
      data: {
        turn: 1, step: 3,
        message: { content: `答案里可能引用 ${SECRETS[4]} 和 ${SECRETS[2]}`, source: { model: 'deepseek-v4-flash' } },
        usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 5000, cacheWriteTokens: 0 },
      },
    },
    // 标题里带 token
    { type: 'session/title', time: 1600, data: { title: `排查 ${SECRETS[1]} 失败` } },
  ]

  for (const event of events) {
    const rows = projector.onEvent('s1', event, { id: 's1', header: { cwd: '/home/user/secret-project' } })
    if (rows.length > 0) store.append('s1', rows)
  }
  store.flush()

  const file = join(dir, readdirSync(dir).find((name) => name.endsWith('.jsonl')))
  return { text: readFileSync(file, 'utf8'), projector, store }
}

test('落盘原文不含任何密钥、路径、SQL 或代码片段', () => {
  const { text } = run()
  for (const secret of SECRETS) {
    assert.equal(text.includes(secret), false, `泄漏了：${secret}`)
  }
})

test('工作区只留目录名，不留绝对路径', () => {
  const { text } = run()
  assert.equal(text.includes('/home/user/secret-project'), false)
  assert.equal(text.includes('secret-project'), false)
})

test('错误只留错误码', () => {
  const { text } = run()
  const rows = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const failed = rows.find((row) => row.op === 'tool.call' && row.ok === false)
  assert.ok(failed)
  assert.equal(failed.errCode, 'E2E_TIMEOUT')
  assert.equal(Object.prototype.hasOwnProperty.call(failed, 'message'), false)
})

test('结构字段该留的都留下（证明不是"全删了"假通过）', () => {
  const { text } = run()
  const rows = text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const model = rows.find((row) => row.op === 'model.call')
  assert.equal(model.model, 'deepseek-v4-flash')
  assert.ok(model.cost.amount > 0)
  assert.deepEqual(model.meas.map((m) => m.unit).sort(), ['token.cache_read', 'token.input', 'token.output'])
  assert.ok(rows.some((row) => row.op === 'tool.call' && row.tool === 'read_file'))
})

test('标题保留但已擦除密钥', () => {
  const { projector } = run()
  const meta = projector.metaOf('s1')
  assert.ok(meta.title.includes('排查'))
  assert.equal(meta.title.includes('npm_'), false)
})
