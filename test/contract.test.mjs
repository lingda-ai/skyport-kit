/**
 * 跨包契约测试 —— 合仓的唯一硬收益。
 *
 * 这些断言在分仓时代做不到：改 replay 的 provide 键，CI 里没人替 skyport 报错，
 * 于是真机上把"已安装"读成"未安装"（0.1.0 就是这么坏的）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

test('replay 对外 provide 的键与 skyport 的读取方式一致', () => {
    const replay = read('packages/replay/index.js')
    // replay 必须同时给出 list（= listSessions），这是 skyport 直连的名字
    assert.match(replay, /list:\s*store\.listSessions/, 'replay 的 provide 载荷里缺少 list 键')

    const skyport = read('packages/skyport/lib/collect.js')
    // skyport 必须两种命名都认，且以 list 为准
    assert.match(skyport, /typeof replay\.list === 'function'/, 'skyport 没有兼容 replay.list')
    assert.match(skyport, /typeof replay\.listSessions === 'function'/, 'skyport 丢了 listSessions 兼容分支')
})

test('每个包都带合规 LICENSE，且 license 字段一致', async () => {
    const pkgs = ['tower', 'ledger', 'replay', 'quota', 'vault', 'skyport']
    for (const p of pkgs) {
        const pkg = JSON.parse(read(`packages/${p}/package.json`))
        assert.equal(pkg.license, 'Apache-2.0', `${p} 的 license 字段不是 Apache-2.0`)
        const license = read(`packages/${p}/LICENSE`)
        assert.match(license, /END OF TERMS AND CONDITIONS/, `${p} 的 LICENSE 不是 Apache-2.0 全文`)
    }
})

test('包名与目录名对齐，避免发布时名字错位', () => {
    const dirs = ['tower', 'ledger', 'replay', 'quota', 'vault', 'skyport']
    for (const d of dirs) {
        const pkg = JSON.parse(read(`packages/${d}/package.json`))
        const expected = d === 'tower' ? 'dsh-plugin-tower' : `@lingda-ai/dsh-plugin-${d}`
        assert.equal(pkg.name, expected, `${d} 目录对应包名应为 ${expected}`)
    }
})

test('元包把五个面板都装上，且 patch 与依赖一一对应', () => {
    const pkg = JSON.parse(read('packages/skyport-kit/package.json'))
    const deps = Object.keys(pkg.dependencies || {})
    assert.deepEqual(deps.sort(), [
        '@lingda-ai/dsh-plugin-ledger',
        '@lingda-ai/dsh-plugin-quota',
        '@lingda-ai/dsh-plugin-replay',
        '@lingda-ai/dsh-plugin-skyport',
        '@lingda-ai/dsh-plugin-vault',
    ], '元包依赖必须正好是五个面板包')

    const patch = read('packages/skyport-kit/cordis.patch.yml')
    const names = [...patch.matchAll(/name:\s*'([^']+)'/g)].map((m) => m[1])
    assert.deepEqual(names.sort(), deps.slice().sort(), 'patch 里的 name 必须与 dependencies 完全一致，否则装了不生效')

    const ids = [...patch.matchAll(/id:\s*([A-Za-z0-9-]+)/g)].map((m) => m[1])
    assert.equal(new Set(ids).size, ids.length, 'patch 里 id 不能重复，否则后写的会盖掉前一行')

    assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml', '元包必须声明 bundle.patch')
    assert.equal(pkg.license, 'Apache-2.0')
    assert.match(read('packages/skyport-kit/LICENSE'), /END OF TERMS AND CONDITIONS/)
})

/**
 * 市场收录的三条硬门 —— dsh-plugin.org 与 dsh-plugin-shop 都是按这三条判的，
 * 任一不满足就是 404 或 invalid-catalog。写成断言，比写进文档管用。
 */
test('每个包的 repository 指回自己的镜像仓（hub 按此绑定 npm 包）', () => {
    for (const p of ['tower', 'ledger', 'replay', 'quota', 'vault', 'skyport']) {
        const pkg = JSON.parse(read(`packages/${p}/package.json`))
        const expected = p === 'tower' ? 'dsh-plugin-tower' : `dsh-plugin-${p}`
        const url = (pkg.repository || {}).url || ''
        assert.equal(url, `git+https://github.com/lingda-ai/${expected}.git`,
            `${p} 的 repository 必须是 ${expected}，指向合仓会让 hub 判为不存在`)
        assert.equal((pkg.repository || {}).directory, undefined, `${p} 带 directory 字段 hub 不认`)
    }
})

test('catalog 摘要不超过 200 字符、分类在 dsh-plugin.org 词表内', () => {
    // 词表以 dsh-plugin.org 为准（站点索引里出现的全部 11 个值），不是 shop 的 ui/tool。
    const allowed = new Set([
        'interface', 'session', 'memory', 'tools', 'agent',
        'workflow', 'integration', 'model', 'dev', 'knowledge', 'fun',
    ])
    for (const p of ['tower', 'ledger', 'replay', 'quota', 'vault', 'skyport']) {
        const catalog = JSON.parse(read(`packages/${p}/package.json`)).dsh?.catalog || {}
        const en = catalog.summary?.en || ''
        assert.ok(en.length > 0, `${p} 缺 summary.en，市场会判 no-summary`)
        assert.ok(en.length <= 200, `${p} 的 summary.en 有 ${en.length} 字符，市场硬上限 200（超了判 invalid-catalog）`)
        assert.ok(allowed.has(catalog.category),
            `${p} 的 category=${catalog.category} 不在 dsh-plugin.org 词表内（用 ui/tool 这类 shop 词会被站点改判）`)
        const zh = catalog.summary?.zh || ''
        assert.ok(zh.length > 0 && zh.length <= 200, `${p} 的 summary.zh 长度 ${zh.length} 超限或缺席`)
    }
})
