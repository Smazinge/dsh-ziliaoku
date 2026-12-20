#!/usr/bin/env node
'use strict'

/**
 * 文档入库与正文读取：宿主侧隔离自测。
 *
 * 覆盖：
 *   1. md / txt 进索引，查询能返回
 *   2. 工作区根层的散落文稿也收（只看根层，不递归）
 *   3. 图片的品牌白名单口径不变（认不出品牌的图仍然不收）
 *   4. psd / ai 这类工程文件仍然不收
 *   5. AI 登记文档不再被品牌白名单挡下
 *   6. 正文能读出来（md / txt 直读）
 *
 * 数据目录用 env 指向临时目录，宿主工作区服务用假实现，
 * 全程不碰真实索引、真实文件与真实工作区。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const root = mkdtempSync(join(tmpdir(), 'zl-docs-'))
const data = join(root, 'data')
const wsDir = join(root, '夹具工作区')
const docsDir = join(root, '夹具')
mkdirSync(join(data), { recursive: true })
mkdirSync(join(wsDir, '成品'), { recursive: true })
mkdirSync(docsDir, { recursive: true })

// 旧数据目录指向不存在的路径：避免模块加载时把真实数据拷进临时目录
process.env.DSH_ZILIAOKU_HOME = data
process.env.DSH_ZILIAOKU_LEGACY_HOME = join(root, 'no-legacy')

const rootDoc = join(wsDir, '根层文稿.md')
const outputDoc = join(wsDir, '成品', '成品说明.md')
const pngPath = join(wsDir, '成品', '海报.png')
const psdPath = join(docsDir, '工程.psd')
const txtPath = join(docsDir, '说明.txt')
const mdPath = join(docsDir, '候选规则清单.md')
const newDocPath = join(docsDir, '登记.txt')
writeFileSync(rootDoc, '# 根层文稿\n', 'utf8')
writeFileSync(outputDoc, '# 成品说明\n', 'utf8')
writeFileSync(pngPath, 'fake-png', 'utf8')
writeFileSync(psdPath, 'fake-psd', 'utf8')
writeFileSync(txtPath, '一行说明\n', 'utf8')
writeFileSync(mdPath, '# 候选规则\n- 文案类返工\n', 'utf8')

// 一个绑定的工作区 + 一个本地文件夹来源
writeFileSync(join(data, 'workspace-bindings.json'), JSON.stringify({
  version: 1,
  bindings: [{ id: 'w1', name: '夹具工作区', path: wsDir }],
  folders: [{ id: 'folder:test', path: docsDir, name: '夹具' }],
}, null, 2), 'utf8')

const index = await import('../lib/index.mjs')
const { readDocText } = await import('../lib/doc-text.mjs')

// 假宿主：只给工作区注册表，别的服务缺席也不该拖垮插件
const cleanups = []
index.apply({
  inject(names, fn) {
    fn({
      get: () => undefined,
      effect: (effect) => { const c = effect(); if (typeof c === 'function') cleanups.push(c) },
      connection: { fetch: { register: () => ({ dispose() {} }) } },
      webServer: { register: () => ({ dispose() {} }) },
      workspaceRegistry: { list: () => [{ id: 'w1', title: '夹具工作区', path: wsDir }] },
    })
  },
})

let passed = 0
function check(name, fn) {
  try {
    fn()
    console.log('PASS ' + name)
    passed++
  } catch (error) {
    console.error('FAIL ' + name + ': ' + (error && error.message))
    process.exitCode = 1
  }
}

const readIndex = () => JSON.parse(readFileSync(join(data, 'index.json'), 'utf8'))

try {
  const scanned = index.scan({})
  check('扫描收录 md / txt 文档', () => {
    assert.equal(scanned.ok, true, JSON.stringify(scanned))
    const files = readIndex().items.map((it) => it.file)
    assert.ok(files.includes('候选规则清单.md'), JSON.stringify(files))
    assert.ok(files.includes('说明.txt'), JSON.stringify(files))
  })

  check('工作区根层的散落文稿也收', () => {
    const files = readIndex().items.map((it) => it.file)
    assert.ok(files.includes('根层文稿.md'), JSON.stringify(files))
  })

  check('工程文件仍然不收（psd / ai 不入库）', () => {
    const files = readIndex().items.map((it) => it.file)
    assert.equal(files.includes('工程.psd'), false, JSON.stringify(files))
  })

  check('图片口径不变：认不出品牌的图仍然不收', () => {
    const files = readIndex().items.map((it) => it.file)
    assert.equal(files.includes('海报.png'), false, JSON.stringify(files))
  })

  check('查询能返回文档条目并计入统计', () => {
    const result = index.query(new URLSearchParams())
    assert.equal(result.ok, true)
    assert.equal(result.count, 4, JSON.stringify(result.count))
    assert.equal(result.total, 4, JSON.stringify(result.total))
    assert.ok(result.items.some((it) => it.ext === '.md'))
    assert.ok(result.items.some((it) => it.ext === '.txt'))
  })

  check('AI 登记文档不再被品牌白名单挡下', () => {
    writeFileSync(newDocPath, '登记用\n', 'utf8')
    const result = index.archive({ path: newDocPath, source: 'ai' })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.action, 'created')
  })

  check('正文读得出来（md / txt）', () => {
    const md = readDocText(mdPath)
    assert.equal(md.ok, true, JSON.stringify(md))
    assert.match(md.text, /文案类返工/)
    const txt = readDocText(txtPath)
    assert.equal(txt.ok, true, JSON.stringify(txt))
    assert.match(txt.text, /一行说明/)
  })

  check('不支持的类型明确报错，不抛异常', () => {
    const result = readDocText(psdPath)
    assert.equal(result.ok, false)
    assert.match(result.error, /不支持的文件类型/)
  })

  console.log(`文档入库与正文读取隔离自测：${passed}/${passed} 通过`)
  console.log('Isolation: 临时数据目录 + 临时来源；假工作区注册表；不碰真实索引、真实文件与真实工作区')
} finally {
  for (const cleanup of cleanups.reverse()) { try { cleanup() } catch {} }
  rmSync(root, { recursive: true, force: true })
}
