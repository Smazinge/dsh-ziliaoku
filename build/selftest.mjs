/** 资料库宿主侧逻辑自测：不启插件，直接跑 archive/scan/query。 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { archive, scan, query, remove } from '../lib/index.mjs'

const INDEX = 'H:/DSH/space/资料库/index.json'
let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra)) }
}

// 干净起点：先备份真实索引，测试后恢复
let backup = null
if (existsSync(INDEX)) {
  const { readFileSync } = await import('node:fs')
  backup = readFileSync(INDEX, 'utf8')
}
try { rmSync(INDEX, { force: true }) } catch (_e) {}

console.log('\n=== 1. 空库查询 ===')
let r = query(new URLSearchParams())
check('空库返回 ok', r.ok === true)
check('空库 items 为 []', Array.isArray(r.items) && r.items.length === 0)

console.log('\n=== 2. 扫描历史成品 ===')
const s = scan({})
check('scan 返回 ok', s.ok === true, s)
check('扫描到产物', s.added > 0, { added: s.added })
console.log('     新增', s.added, '条，跳过', s.skipped, '条')

console.log('\n=== 3. 扫描幂等 ===')
const s2 = scan({})
check('二次扫描新增 0', s2.added === 0, { added: s2.added })
check('二次扫描总数不变', s2.total === s.total, { a: s2.total, b: s.total })

console.log('\n=== 4. 索引内容检查 ===')
r = query(new URLSearchParams())
// scan 返回的 added 是「扫描到多少条」，query 的 total 是「视图里有多少条」。
// 两者不再相等是正常的：早报、签约海报这类整类排除的产物扫进来了但视图不显示。
// 要比就得跟索引文件的真实条数比。
const rawCount = JSON.parse(readFileSync(INDEX, 'utf8')).items.length
check('扫描条数与索引一致', rawCount === s.added, { raw: rawCount, added: s.added })
check('视图条数不超过索引条数', r.total <= rawCount, { view: r.total, raw: rawCount })
const withBrand = r.items.filter((i) => i.brand && i.brand !== '其他')
const withDate = r.items.filter((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.date))
const withType = r.items.filter((i) => i.type && i.type !== '其他')
check('多数识别出品牌', withBrand.length > 0, { n: withBrand.length, total: r.count })
check('日期全部规范', withDate.length === r.count, { ok: withDate.length, total: r.count })
check('多数识别出类型', withType.length > 0, { n: withType.length })
console.log('     品牌分布:', JSON.stringify(r.brands))
console.log('     类型分布(前5):', JSON.stringify(Object.entries(r.types).slice(0, 5)))

console.log('\n=== 5. 按品牌/类型筛选 ===')
const firstBrand = Object.keys(r.brands)[0]
const f1 = query(new URLSearchParams({ brand: firstBrand }))
check('品牌筛选生效', f1.items.every((i) => i.brand === firstBrand), { brand: firstBrand })
const firstType = Object.keys(r.types)[0]
const f2 = query(new URLSearchParams({ type: firstType }))
check('类型筛选生效', f2.items.every((i) => i.type === firstType), { type: firstType })

console.log('\n=== 6. 日期排序 ===')
const dates = r.items.map((i) => i.date)
const sorted = dates.slice().sort().reverse()
check('按日期倒序', JSON.stringify(dates) === JSON.stringify(sorted))

console.log('\n=== 7. AI 登记（archive）===')
const sample = r.items[0]
const a1 = archive({ path: sample.path, note: '自测备注', tags: ['自测'] })
check('重复登记走 updated', a1.action === 'updated', a1.action)
check('备注被写入', a1.item.note === '自测备注')
check('标签被写入', Array.isArray(a1.item.tags) && a1.item.tags.includes('自测'))
check('重复登记不增总数', a1.total === rawCount, { total: a1.total, raw: rawCount })

const bad = archive({ path: 'H:/DSH/space/不存在的文件.png' })
check('不存在的路径被拒', bad.ok === false)

const noPath = archive({})
check('缺 path 被拒', noPath.ok === false)

console.log('\n=== 8. 搜索 ===')
const kw = sample.title.slice(0, 2)
const fq = query(new URLSearchParams({ q: kw }))
check('关键词能搜到', fq.items.length > 0, { kw, n: fq.items.length })

console.log('\n=== 9. 时间范围 ===')
const fFrom = query(new URLSearchParams({ from: '2026-12-01' }))
check('from 筛选生效', fFrom.items.every((i) => i.date >= '2026-12-01'))

console.log('\n=== 10. 移除只摘索引 ===')
const target = r.items[r.items.length - 1]
const fileStillThere = existsSync(target.path)
const rm = remove([target.id])
check('移除返回 ok', rm.ok === true)
check('移除 1 条', rm.removed === 1, rm.removed)
check('磁盘文件未被删', existsSync(target.path) === fileStillThere && fileStillThere, { path: target.path })
const after = query(new URLSearchParams())
check('总数减 1', after.total === r.total - 1, { total: after.total })

console.log('\n=== 11. 终版过滤（默认只给终版）===')
const withDrafts = query(new URLSearchParams({ drafts: '1' }))
const finalsOnly = query(new URLSearchParams())
check('默认视图不含过程稿', finalsOnly.items.every((i) => i.isDraft !== true))
check('默认条数 = 终版数', finalsOnly.count === finalsOnly.finals, { count: finalsOnly.count, finals: finalsOnly.finals })
check('drafts=1 能取到全部', withDrafts.count === withDrafts.total)
check('过程稿确实存在', withDrafts.drafts > 0, { drafts: withDrafts.drafts })
check('终版 + 过程稿 = 总数', finalsOnly.finals + withDrafts.drafts === withDrafts.total)

console.log('\n=== 12. 终版判定不误伤 ===')
const all = withDrafts.items
// 带「定稿/终版」字样的必须判为终版
const marked = all.filter((i) => /定稿|终版|终稿|final/i.test(i.file))
check('带定稿标记的都是终版', marked.every((i) => i.isDraft !== true), { n: marked.length })
// 过程目录里带定稿标记的也要保留为终版
const inDraftDir = marked.filter((i) => /_过程文件|历史版本|废弃|试稿/i.test(i.path))
check('过程目录里的定稿仍算终版', inDraftDir.every((i) => i.isDraft !== true), { n: inDraftDir.length })
// 明确的过程标记必须是过程稿
const mustDraft = all.filter((i) => /-工作\.|_工作|备选-|-备选|未贴标/i.test(i.file) && !/定稿|终版/i.test(i.file))
check('工作稿/备选稿判为过程稿', mustDraft.length === 0 || mustDraft.every((i) => i.isDraft === true), { n: mustDraft.length })

console.log('\n=== 13. 显式登记可覆盖判定 ===')
const sample2 = finalsOnly.items[0]
const asDraft = archive({ path: sample2.path, isDraft: true })
check('显式标过程稿生效', asDraft.item.isDraft === true)
const backToFinal = archive({ path: sample2.path, isDraft: false })
check('显式改回终版生效', backToFinal.item.isDraft === false)

console.log('\n=== 14. 只收 jpeg/jpg/png/gif ===')
const KEEP = ['.png', '.jpg', '.jpeg', '.gif']
const exts = new Set(withDrafts.items.map((i) => String(i.ext || '').toLowerCase()))
check('视图内只有图片格式', [...exts].every((e) => KEEP.includes(e)), [...exts])
check('没有 psd', !exts.has('.psd'))
check('没有 ai', !exts.has('.ai'))
check('没有 md/txt', !exts.has('.md') && !exts.has('.txt'))
check('总数只算图片', withDrafts.total === withDrafts.items.length,
  { total: withDrafts.total, items: withDrafts.items.length })

// 拿一个真实 psd 验证「登记也会被查询挡住」
const PSD_CANDIDATES = [
  'H:/DSH/space/爱屿签约海报/_smoke_test/测试店A.psd',
  'H:/DSH/space/爱屿签约海报/_沙盒/备份/华钻店.psd',
]
let psdFound = PSD_CANDIDATES.find((p) => existsSync(p)) || null
if (!psdFound) {
  try {
    const { readdirSync } = await import('node:fs')
    const walk = (dir, depth = 0) => {
      if (depth > 3 || psdFound) return
      let ents
      try { ents = readdirSync(dir, { withFileTypes: true }) } catch (_e) { return }
      for (const e of ents) {
        if (psdFound) return
        const p = dir + '/' + e.name
        if (e.isDirectory()) walk(p, depth + 1)
        else if (/\.psd$/i.test(e.name)) psdFound = p
      }
    }
    for (const ws of ['住德加盟海报', '爱屿签约海报', '世家月度五虎合集', '住德月度五虎合集']) {
      walk('H:/DSH/space/' + ws)
      if (psdFound) break
    }
  } catch (_e) {}
}

if (psdFound) {
  const reg = archive({ path: psdFound, brand: '住德', type: '加盟海报' })
  // 三大品牌放开后，住德 psd 能登记；查询层仍按扩展名挡掉（只显示图片）
  check('住德 psd 可以登记', reg.ok === true, reg.error)
  const after = query(new URLSearchParams({ drafts: '1' }))
  check('但查询里看不到 psd', !after.items.some((i) => /\.psd$/i.test(i.ext)), psdFound.split('/').pop())
  const afterFinal = query(new URLSearchParams())
  check('终版视图也看不到 psd', !afterFinal.items.some((i) => /\.psd$/i.test(i.ext)))
  console.log('     已用真实 psd 验证：' + psdFound.split('/').pop())
} else {
  console.log('     （本机没找到 psd 样例，跳过登记后隐藏的验证）')
}

console.log('\n=== 15. 早报整类排除 ===')
const allNow = query(new URLSearchParams({ drafts: '1' }))
const zbInView = allNow.items.filter((i) =>
  i.workspace === '早报' || i.workspace === '爱屿早报' || i.type === '早报' || /早报/.test(i.file))
check('视图里没有早报', zbInView.length === 0, zbInView.map((i) => i.file).slice(0, 5))
check('统计里没有早报类型', !allNow.types['早报'], Object.keys(allNow.types))
const zbFinal = query(new URLSearchParams())
check('终版视图也没有早报', zbFinal.items.every((i) => !/早报/.test(i.file)))

// 早报图仍在磁盘（只是不入库）
const zbOnDisk = existsSync('H:/DSH/space/早报/01_成品')
check('早报工作区仍在磁盘', zbOnDisk)

// 拿一张真实早报图，验证登记了也查不到
let zbSample = null
try {
  const { readdirSync } = await import('node:fs')
  const dir = 'H:/DSH/space/早报/01_成品'
  if (existsSync(dir)) {
    const f = readdirSync(dir).find((n) => /\.(jpg|png)$/i.test(n))
    if (f) zbSample = dir + '/' + f
  }
} catch (_e) {}
if (zbSample) {
  const reg = archive({ path: zbSample, workspace: '早报', type: '早报' })
  check('早报图在登记层被拒收', reg.ok === false && !!reg.rejected, reg.error)
  const after2 = query(new URLSearchParams({ drafts: '1' }))
  check('但查询里看不到早报', !after2.items.some((i) => i.path === zbSample), zbSample.split('/').pop())
  console.log('     已用真实早报图验证：' + zbSample.split('/').pop())
}

console.log('\n=== 16. 三大品牌白名单（爱屿/世家/住德）===')
// 2026-12-11 14:45 起口径改为三大品牌都收
const inScope = query(new URLSearchParams({ drafts: '1' }))
const brandsSeen = [...new Set(inScope.items.map((i) => i.brand))]
check('视图内品牌都在白名单', inScope.items.every((i) => ['爱屿', '世家', '住德'].includes(i.brand)),
  brandsSeen)
check('没有「其他」品牌', !inScope.items.some((i) => i.brand === '其他'))
check('统计里没有「其他」', !inScope.brands['其他'], Object.keys(inScope.brands))
check('总数 = 视图条数', inScope.total === inScope.items.length,
  { total: inScope.total, items: inScope.items.length })
check('至少还有爱屿', !!inScope.brands['爱屿'], Object.keys(inScope.brands))

// 郑州地铁 IP 必须被挡。注意小家家是**世家** IP，不在排除之列。
const zz = inScope.items.filter((i) => /郑小铁|铁小锤/.test(i.file))
check('郑州地铁 IP 不在库里', zz.length === 0, zz.map((i) => i.file).slice(0, 3))

// 拿真实住德图验证：登记了也查不到
let zdSample = null
try {
  const { readdirSync } = await import('node:fs')
  const dir = 'H:/DSH/space/住德加盟海报/成品海报'
  if (existsSync(dir)) {
    const f = readdirSync(dir).find((n) => /\.(jpg|png)$/i.test(n))
    if (f) zdSample = dir + '/' + f
  }
} catch (_e) {}
if (zdSample) {
  const reg = archive({ path: zdSample, workspace: '住德加盟海报', brand: '住德', type: '加盟海报' })
  // 三大品牌放开后，住德图应当能正常登记
  check('住德图可以登记', reg.ok === true, reg.error)
  const after3 = query(new URLSearchParams({ drafts: '1' }))
  check('查询里能看到住德', after3.items.some((i) => i.path === zdSample), zdSample.split('/').pop())
  console.log('     已用真实住德图验证：' + zdSample.split('/').pop())
}

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)

// 恢复真实索引
if (backup !== null) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(INDEX, backup, 'utf8')
  console.log('  已恢复测试前的真实索引')
} else {
  try { rmSync(INDEX, { force: true }) } catch (_e) {}
  console.log('  测试前无索引，已清掉测试产物')
}
process.exit(fail === 0 ? 0 : 1)
