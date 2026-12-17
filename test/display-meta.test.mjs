import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 元包同样要带展示元数据，否则「已安装插件」里显示成包名。
 * 宿主逻辑：读 locale/*.json 的 meta.title，缺失则退回 package.json.name。
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgDir = join(root, 'packages', 'skyport-kit')
const readJson = async (rel) => JSON.parse(await readFile(join(pkgDir, rel), 'utf8'))

test('元包 locale 提供 meta.title / meta.description', async () => {
  const zh = await readJson('locale/zh.json')
  const en = await readJson('locale/en.json')
  assert.equal(zh.meta?.title, '空港套件')
  assert.equal(en.meta?.title, 'Skyport Kit')
  for (const dict of [zh, en]) {
    assert.ok(typeof dict.meta?.title === 'string' && dict.meta.title.length > 0)
    assert.ok(typeof dict.meta?.description === 'string' && dict.meta.description.length > 0)
  }
})

test('元包 exports 暴露 locale/*.json 与 icon，files 一并打包', async () => {
  const pkg = await readJson('package.json')
  assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports?.['./icon'], './icon.svg')
  assert.ok(pkg.files?.includes('locale/*.json'))
  assert.ok(pkg.files?.includes('icon.svg'))
})

test('元包 icon.svg 存在且不超过 256 KiB，依赖里的 ledger 不低于 0.1.42', async () => {
  const icon = join(pkgDir, 'icon.svg')
  assert.ok(existsSync(icon), 'icon.svg 缺失')
  assert.ok(statSync(icon).size <= 256 * 1024)
  const pkg = await readJson('package.json')
  const deps = pkg.dependencies?.['@lingda-ai/dsh-plugin-ledger'] ?? ''
  assert.ok(
    deps.startsWith('0.1.4') && Number(deps.split('.').pop()) >= 42,
    `元包依赖的 ledger 版本 ${deps} 低于 0.1.42，装完后内层插件仍会显示包名`,
  )
})