/**
 * 返工记录与规则库自测（隔离：全程用临时目录，不读写真实索引与真实仓库）。
 * 跑法：cd H:/DSH/space/资料库插件/bundle && ELECTRON_RUN_AS_NODE=1 "H:/DSH/程序/DeepSeek Harness.exe" build/test-knowledge.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createKnowledge } from '../lib/knowledge.mjs'
import { createFixtureHarness } from './selftest.mjs'

let passed = 0
function ok(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok ${name}`)
  } catch (error) {
    console.error(`  FAIL ${name}: ${error && error.message}`)
    process.exitCode = 1
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-knowledge-'))
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-vault-'))
const workspaces = [
  { id: 'w1', path: path.join(tmpRoot, '早报'), title: '早报' },
  { id: 'w2', path: path.join(tmpRoot, '住德加盟海报'), title: '住德加盟海报' },
]
for (const w of workspaces) fs.mkdirSync(w.path, { recursive: true })

const knowledge = createKnowledge({
  root: tmpRoot,
  listWorkspaces: () => workspaces,
})

console.log('返工记录与规则库自测')

ok('默认配置里 vaultPath 为空', () => {
  assert.equal(knowledge.config().vaultPath, '')
  assert.equal(knowledge.config().reworkDir, '02_高价值/返工卡片')
  assert.equal(knowledge.config().rulesDir, '03_模板库')
})

ok('未配置 vaultPath 时拒绝写返工卡', () => {
  const r = knowledge.writeReworkCard({ phenomenon: '标题溢出', cause: '字号过大' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'VAULT_PATH_MISSING')
})

ok('保存配置只接受已知字段', () => {
  const r = knowledge.saveConfig({ vaultPath: vault, summarizeThreshold: 3, bogus: 'x' })
  assert.equal(r.ok, true)
  assert.equal(r.config.vaultPath, vault)
  assert.equal(r.config.summarizeThreshold, 3)
  assert.equal(r.config.bogus, undefined)
  const raw = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'knowledge.json'), 'utf8'))
  assert.equal(raw.bogus, undefined)
})

ok('现象或原因为空时拒绝写卡', () => {
  const r = knowledge.writeReworkCard({ phenomenon: '  ', cause: '字号过大' })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'FIELDS_REQUIRED')
})

ok('写返工卡落在 02_高价值/返工卡片/<工作区>/', () => {
  const r = knowledge.writeReworkCard({
    phenomenon: '标题溢出', cause: '字号过大', project: '早报',
    brand: '住德', stage: '出图', productPath: 'H:/x/早报.png', cwd: workspaces[0].path,
  })
  assert.equal(r.ok, true)
  assert.equal(r.scope, '早报')
  const abs = path.join(vault, '02_高价值', '返工卡片', '早报', path.basename(r.file))
  assert.equal(fs.existsSync(abs), true)
  const text = fs.readFileSync(abs, 'utf8')
  assert.match(text, /## 现象/)
  assert.match(text, /字号过大/)
  assert.match(text, /项目: "早报"/)
})

ok('会话落在工作区子目录时归到工作区本身', () => {
  const sub = path.join(workspaces[1].path, 'web')
  fs.mkdirSync(sub, { recursive: true })
  const r = knowledge.writeReworkCard({ phenomenon: '门头无LOGO', cause: '素材漏交', cwd: sub })
  assert.equal(r.scope, '住德加盟海报')
})

ok('读回返工卡的现象与原因', () => {
  const cards = knowledge.listReworkCards('早报')
  assert.equal(cards.length, 1)
  assert.equal(cards[0].phenomenon, '标题溢出')
  assert.equal(cards[0].cause, '字号过大')
  assert.equal(cards[0].project, '早报')
})

ok('同名卡片不覆盖', () => {
  const r = knowledge.writeReworkCard({ phenomenon: '标题溢出', cause: '字号过大', project: '早报', cwd: workspaces[0].path })
  assert.equal(r.ok, false)
  assert.equal(r.skipped, true)
})

ok('同类原因攒够阈值才列为候选', () => {
  knowledge.writeReworkCard({ phenomenon: '字号偏大', cause: '字号过大', project: '早报', cwd: workspaces[0].path })
  const low = knowledge.summarizeRework({ threshold: 5, cwd: workspaces[0].path })
  assert.equal(low.candidates.length, 0)
  const hit = knowledge.summarizeRework({ threshold: 2, cwd: workspaces[0].path })
  assert.equal(hit.candidates.length, 1)
  assert.equal(hit.candidates[0].count, 2)
  const listFile = path.join(vault, '02_高价值', '早报', '候选规则清单.md')
  assert.equal(fs.existsSync(listFile), true)
  assert.match(fs.readFileSync(listFile, 'utf8'), /字号过大/)
})

ok('候选升级为正式规则写入 03_模板库', () => {
  const r = knowledge.promoteRules({ rules: ['门头必须有 LOGO', '标题不压边'], cwd: workspaces[1].path })
  assert.equal(r.ok, true)
  assert.equal(r.added.length, 2)
  const file = path.join(vault, '03_模板库', '住德加盟海报', '规则.md')
  assert.equal(fs.existsSync(file), true)
  assert.match(fs.readFileSync(file, 'utf8'), /门头必须有 LOGO/)
})

ok('重复升级同一规则不重复写入', () => {
  const r = knowledge.promoteRules({ rules: ['门头必须有 LOGO'], cwd: workspaces[1].path })
  assert.equal(r.added.length, 0)
})

ok('读正式规则返回全局与工作区两组', () => {
  const rules = knowledge.readRules('住德加盟海报')
  assert.equal(rules.scope.length, 2)
  assert.equal(rules.global.length, 0)
})

ok('未确认的规则不会进正式规则', () => {
  const rules = knowledge.readRules('早报')
  assert.equal(rules.scope.length, 0)
})

ok('按成品路径查得到返工记录', () => {
  const found = knowledge.findReworkByProduct('H:/x/早报.png')
  assert.equal(found.length, 1)
  assert.equal(found[0].cause, '字号过大')
})

ok('导出产出账本到 04_产出索引', () => {
  const r = knowledge.exportLedger({
    cwd: workspaces[0].path,
    rows: [{ date: '2026-12-19', brand: '住德', type: '早报', path: 'H:/x/a.png', title: 'A' }],
  })
  assert.equal(r.ok, true)
  const file = path.join(vault, '04_产出索引', '早报', '账本.md')
  assert.equal(fs.existsSync(file), true)
  assert.match(fs.readFileSync(file, 'utf8'), /\| 日期 \| 品牌 \| 类型 \| 成品路径 \| 资料库标题 \|/)
})

ok('为所有工作区建目录', () => {
  const r = knowledge.prepareWorkspaces()
  assert.equal(r.ok, true)
  assert.equal(r.count, 2)
  assert.equal(fs.existsSync(path.join(vault, '02_高价值', '返工卡片', '住德加盟海报')), true)
  assert.equal(fs.existsSync(path.join(vault, '03_模板库', '早报')), true)
  assert.equal(fs.existsSync(path.join(vault, '04_产出索引', '早报')), true)
})

ok('传入勾选列表时只建勾选的工作区，不给未勾的建', () => {
  const selected = [workspaces[1]] // 住德加盟海报
  const r = knowledge.prepareWorkspaces(selected)
  assert.equal(r.ok, true)
  assert.equal(r.count, 1, JSON.stringify(r))
  assert.deepEqual(r.workspaces, ['住德加盟海报'])
  // 用一个全新 vault 验证：未勾的工作区目录不会出现
  const freshVault = path.join(tmpRoot, 'fresh-vault')
  const fresh = createKnowledge({ root: tmpRoot, listWorkspaces: () => workspaces })
  const cfgPath = path.join(tmpRoot, 'knowledge.json')
  const oldCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
  fs.writeFileSync(cfgPath, JSON.stringify({ ...oldCfg, vaultPath: freshVault }), 'utf8')
  const r2 = fresh.prepareWorkspaces(selected)
  assert.equal(r2.count, 1, JSON.stringify(r2))
  assert.equal(fs.existsSync(path.join(freshVault, '03_模板库', '住德加盟海报')), true)
  assert.equal(fs.existsSync(path.join(freshVault, '03_模板库', '早报')), false)
  fs.writeFileSync(cfgPath, JSON.stringify(oldCfg), 'utf8')
})

ok('显式指定工作区时按它落盘，不看当前目录', () => {
  const r = knowledge.writeReworkCard({
    phenomenon: '显式分域', cause: '显式分域原因', scope: '住德加盟海报', cwd: workspaces[0].path,
  })
  assert.equal(r.ok, true)
  assert.equal(r.scope, '住德加盟海报')
  assert.ok(r.file.includes('住德加盟海报'))
})

ok('显式工作区含路径分隔符时拒绝', () => {
  const r = knowledge.writeReworkCard({ phenomenon: 'x', cause: 'y', scope: '../逃逸' })
  assert.equal(r.ok, false)
})

ok('识别不出工作区时退回目录名', () => {
  const solo = createKnowledge({ root: tmpRoot, listWorkspaces: () => [] })
  assert.equal(solo.scopeName(path.join(tmpRoot, '临时目录')), '临时目录')
})

ok('路径越出仓库被拒绝', () => {
  const evil = createKnowledge({ root: tmpRoot, listWorkspaces: () => workspaces })
  evil.saveConfig({ vaultPath: vault, reworkDir: '../../逃逸' })
  assert.throws(() => evil.ensureScopeDirs(evil.config(), '早报'), /越出仓库/)
})

{
  const h = await createFixtureHarness('test-knowledge-get')
  try {
    h.apply()
    const r = await h.call('/knowledge')
    assert.equal(r.status, 200)
    assert.equal(r.json && r.json.ok, true)
    assert.ok(r.json.config && r.json.rules)
    passed++
    console.log('  ok 知识库设置 GET 路由返回合法 JSON（不再 params is not defined）')
    h.summary()
  } finally { h.close() }
}

fs.rmSync(tmpRoot, { recursive: true, force: true })
fs.rmSync(vault, { recursive: true, force: true })
console.log(`\n${passed} 项断言通过`)
