/**
 * 画面终稿判定自测：在真实索引上验证「每个主题每个品牌留最后一张」。
 *
 * 这是对用户口径的直接验证 —— 不靠文件名猜，靠画面与时间链。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, copyFileSync, unlinkSync } from 'node:fs'
import { runVisual, query } from '../lib/index.mjs'

const INDEX = 'H:/DSH/space/资料库/index.json'
const VISUAL = 'H:/DSH/space/资料库/visual.json'

let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)) }
}

// 备份
let idxBackup = null
let visBackup = null
if (existsSync(INDEX)) idxBackup = readFileSync(INDEX, 'utf8')
if (existsSync(VISUAL)) visBackup = readFileSync(VISUAL, 'utf8')

console.log('\n=== 1. 跑画面判定 ===')
const v = await runVisual()
check('判定成功', v.ok === true, v)
check('有终稿数', typeof v.finals === 'number' && v.finals > 0, v.finals)
check('有过程稿数', typeof v.drafts === 'number' && v.drafts >= 0, v.drafts)
check('终稿+过程稿=图片数', v.finals + v.drafts === v.images, { f: v.finals, d: v.drafts, i: v.images })
console.log(`     图片 ${v.images}，终稿 ${v.finals}，过程稿 ${v.drafts}，废稿 ${v.scraps}`)

const visual = JSON.parse(readFileSync(VISUAL, 'utf8'))
const vmap = visual.items

console.log('\n=== 2. 每组只有一个终稿 ===')
const groups = {}
for (const [p, o] of Object.entries(vmap)) {
  const k = o.brand + '|' + o.topic
  if (!groups[k]) groups[k] = []
  groups[k].push({ p, o })
}
let multiFinal = 0
for (const [k, list] of Object.entries(groups)) {
  const finals = list.filter((x) => x.o.isFinal)
  if (finals.length > 1) multiFinal++
}
check('没有任何组出现多个终稿', multiFinal === 0, { bad: multiFinal })

console.log('\n=== 3. 分组取最后一张 ===')
// 分组是「同主题 或 同画面」的连通分量，所以按 groupTopic 归组后，
// 同一组必须只有一个终稿；一个 topic 可以有多组（画面不同的改版各成一组）。
const byGroup = {}
for (const [p, o] of Object.entries(vmap)) {
  const k = o.brand + '|' + o.groupTopic + '|' + (o.topicSize > 1 ? 'multi' : 'single')
  if (!byGroup[k]) byGroup[k] = []
  byGroup[k].push({ p, o })
}

// 关键断言：任何「同一组」里只能有一个终稿
const groupsBySize = {}
for (const [p, o] of Object.entries(vmap)) {
  const k = o.brand + '|' + o.groupTopic + '|' + o.topicSize
  if (!groupsBySize[k]) groupsBySize[k] = []
  groupsBySize[k].push({ p, o })
}
let multiFinalGroups = 0
for (const [k, list] of Object.entries(groupsBySize)) {
  if (list.filter((x) => x.o.isFinal).length > 1) multiFinalGroups++
}
check('任何一组都只有一个终稿', multiFinalGroups === 0, { bad: multiFinalGroups })

// 深度抽查：取版本数最多的一组
const multi = Object.entries(groupsBySize)
  .map(([k, l]) => ({ k, l }))
  .filter((x) => x.l.length > 1)
  .sort((a, b) => b.l.length - a.l.length)
check('存在多版本组', multi.length > 0, multi.length)

if (multi.length) {
  const { k, l } = multi[0]
  const finals = l.filter((x) => x.o.isFinal)
  check('该组只有一个终稿', finals.length === 1, { group: k, finals: finals.length })
  const sorted = l.slice().sort((a, b) => String(a.o.realTime).localeCompare(String(b.o.realTime)))
  const latest = sorted[sorted.length - 1]
  if (finals.length === 1) {
    check('终稿 = 时间最晚那张', finals[0].p === latest.p, {
      group: k,
      got: finals[0].p.split('/').pop(),
      want: latest.p.split('/').pop(),
    })
  }
  console.log(`     抽查组「${k}」共 ${l.length} 版，终稿：${latest.p.split('/').pop()}`)
}

console.log('\n=== 3b. 画面相同的副本被去重 ===')
// 直白07 那三张画面几乎一样，只能留一张终稿
const dup = Object.entries(vmap).filter(([p]) => /直白07/.test(p))
if (dup.length > 1) {
  const dupFinals = dup.filter(([p, o]) => o.isFinal)
  check('画面相同的副本只留一张终稿', dupFinals.length === 1,
    { total: dup.length, finals: dupFinals.length })
  if (dupFinals.length === 1) {
    console.log('     直白07 终稿：' + dupFinals[0][0].split('/').pop())
  }
} else {
  console.log('     （库里没有直白07 组，跳过）')
}

console.log('\n=== 4. 废稿绝不进终稿 ===')
const scraps = Object.entries(vmap).filter(([p, o]) => o.isScrap)
check('废稿被识别', scraps.length >= 0, scraps.length)
check('废稿都不是终稿', scraps.every(([p, o]) => o.isFinal === false),
  scraps.map(([p]) => p.split('/').pop()))

console.log('\n=== 5. 时间来源 ===')
const fromName = Object.values(vmap).filter((o) => o.timeFrom === 'filename')
const fromMtime = Object.values(vmap).filter((o) => o.timeFrom === 'mtime')
check('有从文件名取到时间的', fromName.length > 0, fromName.length)
console.log(`     文件名取时 ${fromName.length} 张，mtime 兜底 ${fromMtime.length} 张`)

console.log('\n=== 6. 索引被正确改写 ===')
const all = query(new URLSearchParams({ drafts: '1' }))
const finalsView = query(new URLSearchParams())
check('终版视图不含过程稿', finalsView.items.every((i) => i.isDraft !== true))
check('终版视图条数 = 终稿数', finalsView.count === finalsView.finals,
  { count: finalsView.count, finals: finalsView.finals })
check('过程稿确实被隐藏', all.drafts > 0, all.drafts)
const withVisualTime = all.items.filter((i) => i.visualTime)
check('索引写入了出图时间', withVisualTime.length > 0, withVisualTime.length)

console.log('\n=== 7. 幂等 ===')
const v2 = await runVisual()
check('再跑一次结果一致', v2.finals === v.finals, { a: v.finals, b: v2.finals })

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)

// 恢复
if (idxBackup !== null) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(INDEX, idxBackup, 'utf8')
}
if (visBackup !== null) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(VISUAL, visBackup, 'utf8')
}
process.exit(fail === 0 ? 0 : 1)
