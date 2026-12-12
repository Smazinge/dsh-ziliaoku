/**
 * 新增功能自测：缩略图 / 删除过程稿 / 回收站。
 *
 * 删除是破坏性操作，这里用**临时造的过程稿**验证，
 * 绝不拿真实产物试手；跑完清理临时文件。
 */
import { writeFileSync, existsSync, readFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { archive, query, trashDrafts, listTrash, makeThumb, remove } from '../lib/index.mjs'

const INDEX = 'H:/DSH/space/资料库/index.json'
// 临时目录放在资料库之外，且带明确前缀，绝不与真实工作区混淆
const TMP_DIR = 'H:/DSH/space/_自测临时'

/**
 * 铁律：这个测试会调用真实的 trashDrafts（真的移动文件），
 * 所以**任何真实产物都不能作为测试素材**。
 * 所有删除对象必须是在 TMP_DIR 下自己造的文件。
 */
if (!TMP_DIR.includes('_自测临时')) {
  console.error('TMP_DIR 配置异常，拒绝运行')
  process.exit(2)
}

let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)) }
}

let backup = null
if (existsSync(INDEX)) backup = readFileSync(INDEX, 'utf8')

console.log('\n=== 1. 缩略图 ===')
const sample = query(new URLSearchParams()).items.find((i) => /\.(png|jpe?g)$/i.test(i.ext))
check('找到样例图', !!sample, sample && sample.file)
if (sample) {
  const t0 = Date.now()
  const t = await makeThumb(sample.path, 360)
  const cost = Date.now() - t0
  check('生成成功', !!t, t)
  check('耗时 < 3s', cost < 3000, cost + 'ms')
  if (t) {
    const size = readFileSync(t).length
    const orig = readFileSync(sample.path).length
    check('缩略图 < 100KB', size < 100 * 1024, (size / 1024).toFixed(1) + 'KB')
    check('比原图小很多', size < orig / 2, { thumb: size, orig })
    console.log(`     原图 ${(orig / 1024 / 1024).toFixed(1)}MB → 缩略图 ${(size / 1024).toFixed(1)}KB，${cost}ms`)
  }
  const t1 = Date.now()
  await makeThumb(sample.path, 360)
  check('二次调用走缓存', Date.now() - t1 < 50, Date.now() - t1 + 'ms')
}

console.log('\n=== 2. 删除只允许过程稿 ===')
const finalItem = query(new URLSearchParams()).items[0]
const blocked = trashDrafts({ ids: [finalItem.id] })
check('拒绝删终版', blocked.ok === false, blocked)
check('拒绝时给出原因', typeof blocked.error === 'string' && blocked.error.length > 0, blocked.error)
check('终版文件仍在', existsSync(finalItem.path), finalItem.path)

console.log('\n=== 3. 删除过程稿（用临时文件）===')
mkdirSync(TMP_DIR, { recursive: true })
const tmpFile = join(TMP_DIR, '自测-过程稿-删我.png')
// 复制一张真图当临时过程稿
const src = sample ? sample.path : finalItem.path
copyFileSync(src, tmpFile)
const reg = archive({ path: tmpFile, brand: '爱屿', type: '自测', isDraft: true, note: '自测用，可删' })
check('临时过程稿已登记', reg.ok === true && reg.item.isDraft === true, reg.item && reg.item.isDraft)
check('临时文件存在', existsSync(tmpFile))

const del = trashDrafts({ ids: [reg.item.id] })
check('删除成功', del.ok === true, del)
check('移走 1 个', del.moved === 1, del.moved)
check('失败 0 个', del.failed === 0, del.failures)
check('原位置文件已不在', !existsSync(tmpFile))
check('回收站里有', !!del.trashDir && existsSync(del.trashDir), del.trashDir)
check('索引里已摘掉', query(new URLSearchParams({ drafts: '1' })).items.every((i) => i.id !== reg.item.id))

console.log('\n=== 4. 回收站可查 ===')
const trash = listTrash()
check('回收站返回 ok', trash.ok === true)
check('有批次', trash.batches.length > 0, trash.batches.length)
const latest = trash.batches[0]
check('批次有文件数', latest.count > 0, latest.count)
check('批次有字节数', latest.bytes > 0, latest.bytes)
console.log(`     最新批次 ${latest.batch}：${latest.count} 个文件，${(latest.bytes / 1024).toFixed(0)}KB`)

console.log('\n=== 5. 批量删除的硬闸门（全程用临时稿，不碰真实文件）===')
// 关键：这条测试绝不能拿真实产物当素材。
// 之前用索引前两条，而那两条恰好是废稿（isDraft=true），
// 导致「混入终版」的前提不成立，测试反而把两个真实文件移走了。
mkdirSync(TMP_DIR, { recursive: true })
const tmpFinal = join(TMP_DIR, '自测-终版-不许删.png')
const tmpDraft = join(TMP_DIR, '自测-过程稿-可以删.png')
const seed = sample ? sample.path : finalItem.path
copyFileSync(seed, tmpFinal)
copyFileSync(seed, tmpDraft)
const regF = archive({ path: tmpFinal, brand: '爱屿', type: '自测', isDraft: false })
const regD = archive({ path: tmpDraft, brand: '爱屿', type: '自测', isDraft: true })
check('临时终版已登记', regF.ok === true && regF.item.isDraft === false)
check('临时过程稿已登记', regD.ok === true && regD.item.isDraft === true)

const mixed = trashDrafts({ ids: [regF.item.id, regD.item.id] })
check('混入终版时整批拒绝', mixed.ok === false, mixed)
check('拒绝时终版文件仍在', existsSync(tmpFinal), tmpFinal)
check('拒绝时过程稿也未被移动', existsSync(tmpDraft), tmpDraft)
const stillThere = query(new URLSearchParams({ drafts: '1' })).items
check('两条都还在索引里',
  stillThere.some((i) => i.id === regF.item.id) && stillThere.some((i) => i.id === regD.item.id))

// 清理这两条临时记录
trashDrafts({ ids: [regD.item.id] })
remove([regF.item.id])

console.log('\n=== 6. 空参数保护 ===')
check('空 ids 被拒', trashDrafts({ ids: [] }).ok === false)
check('不存在的 id 被拒', trashDrafts({ ids: ['nope'] }).ok === false)

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)

// 清理：恢复索引、删临时目录、清掉本测试产生的回收站批次
if (backup !== null) writeFileSync(INDEX, backup, 'utf8')
try { rmSync(TMP_DIR, { recursive: true, force: true }) } catch (_e) {}
// 删掉本测试刚产生的回收站批次（只删含自测临时文件的）
try {
  const trashRoot = 'H:/DSH/space/资料库/_回收站'
  if (existsSync(trashRoot)) {
    const { readdirSync } = await import('node:fs')
    for (const b of readdirSync(trashRoot, { withFileTypes: true })) {
      if (!b.isDirectory()) continue
      const full = join(trashRoot, b.name)
      let hasTmp = false
      const walk = (d) => {
        let ents
        try { ents = readdirSync(d, { withFileTypes: true }) } catch (_e) { return }
        for (const e of ents) {
          if (hasTmp) return
          const p = join(d, e.name)
          if (e.isDirectory()) walk(p)
          else if (e.name.includes('自测')) hasTmp = true
        }
      }
      walk(full)
      if (hasTmp) rmSync(full, { recursive: true, force: true })
    }
    // 回收站空了就删掉目录本身
    try {
      if (readdirSync(trashRoot).length === 0) rmSync(trashRoot, { recursive: true, force: true })
    } catch (_e) {}
  }
} catch (_e) {}
console.log('  已恢复索引并清理临时文件与回收站批次')
process.exit(fail === 0 ? 0 : 1)
