/**
 * B 方案：待确认品牌队列。
 *
 * 核心：记录「品牌是哪来的」——文件名写的、目录名推的、还是压根没证据靠路径猜的。
 * 只有最后一种需要人工确认。
 *
 * 用法：node build/patch-brandreview-2026-12-11.mjs [--dry]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const dry = process.argv.includes('--dry')

const byFile = new Map()
function patch(file, edits) {
  if (!byFile.has(file)) {
    const p = resolve(ROOT, file)
    const raw = readFileSync(p)
    if (raw[0] === 0xef) throw new Error(file + ' 带 BOM')
    byFile.set(file, { path: p, before: raw.toString('utf8'), after: raw.toString('utf8'), ids: [] })
  }
  const st = byFile.get(file)
  for (const e of edits) {
    const hit = st.after.split(e.old).length - 1
    if (hit !== 1) throw new Error(`${file} [${e.id}] 命中 ${hit} 次（要求 1）`)
    st.after = st.after.replace(e.old, e.new)
    st.ids.push(e.id)
  }
}

/* ========== 1. 品牌判定同时返回「证据来源」 ========== */

patch('lib/index.mjs', [{
  id: 'brandSource-fn',
  old: `function inferBrand(workspace, fullPath = '') {`,
  new: `/**
 * 品牌是从哪判断出来的。决定这条记录要不要人工确认。
 *
 *   asset-dir  品牌元素目录 -> 确定，不用确认
 *   filename   文件名里写了品牌词 -> 可靠，不用确认
 *   path       目录路径里带品牌词 -> 中等，一般可信
 *   workspace  只靠工作区名推 -> 弱，需要确认
 *   none       完全没证据 -> 需要确认
 */
function inferBrandWithSource(workspace, fullPath = '') {
  const norm = String(fullPath).replace(/\\\\/g, '/')
  const inAsset = norm.match(BRAND_ASSET_ROOT)
  if (inAsset) return { brand: inAsset[2], source: 'asset-dir' }

  const file = norm.split('/').pop() || ''
  for (const [re, brand] of BRAND_IN_TEXT) {
    if (re.test(file)) return { brand, source: 'filename' }
  }
  const dirPart = norm.replace(/\\/[^/]*$/, '')
  for (const [re, brand] of BRAND_IN_TEXT) {
    if (re.test(dirPart)) return { brand, source: 'path' }
  }
  for (const [re, brand] of BRAND_BY_WORKSPACE) {
    if (re.test(workspace)) return { brand, source: 'workspace' }
  }
  if (BRAND_BY_WORKSPACE_EXCLUSIVE[workspace]) {
    return { brand: BRAND_BY_WORKSPACE_EXCLUSIVE[workspace], source: 'workspace' }
  }
  return { brand: '其他', source: 'none' }
}

/** 证据够不够硬。够硬的不进待确认队列。 */
const STRONG_SOURCES = new Set(['asset-dir', 'filename'])

/**
 * 一条记录是否需要人工确认品牌。
 *
 * 注意「path」也算弱证据：Path 里带品牌只能说明这张图**放在了**某个品牌的工作区里，
 * 不等于画面确实是该品牌。比如 爱屿签约海报/成品/华钻店.png ——
 * 路径含「爱屿」所以判爱屿，但画面是不是爱屿的签约海报，人一眼就能看出。
 */
function needsBrandReview(record) {
  if (record.brandConfirmed === true) return false
  const src = record.brandSource
  if (!src) return true
  return !STRONG_SOURCES.has(src)
}

function inferBrand(workspace, fullPath = '') {`,
}])

/* ========== 2. makeRecord 记下证据来源 ========== */

patch('lib/index.mjs', [{
  id: 'makeRecord-brandSource',
  old: `  return {
    id: idOf(path),
    title: String(input.title || base.replace(/\\.[^.]+$/, '')),`,
  new: `  const inferred = inferBrandWithSource(workspace, path)
  return {
    id: idOf(path),
    title: String(input.title || base.replace(/\\.[^.]+$/, '')),`,
}])

patch('lib/index.mjs', [{
  id: 'makeRecord-brand-fields',
  old: `    brand: String(input.brand || '') || inferBrand(workspace, path),`,
  new: `    brand: String(input.brand || '') || inferred.brand,
    // 品牌从哪来的：决定要不要人工确认
    brandSource: String(input.brand || '') ? 'explicit' : inferred.source,
    // 人工确认过的记录不再进待确认队列
    brandConfirmed: input.brandConfirmed === true,
    brandNote: String(input.brandNote || ''),`,
}])

/* ========== 3. 确认接口 ========== */

patch('lib/index.mjs', [{
  id: 'confirmBrand-fn',
  old: `/* ---------------- 移除：只摘索引 ---------------- */`,
  new: `/**
 * 人工确认品牌。
 *
 * 用户在面板上看到图，点一个品牌按钮，就把结果钉死：
 * 写 brand + brandConfirmed=true + brandSource='manual'，
 * 之后无论扫描还是重算都不会再动这条的品牌。
 */
function confirmBrand(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : []
  const single = payload && payload.id ? [{ id: payload.id, brand: payload.brand, note: payload.note }] : []
  const list = items.length ? items : single
  if (!list.length) return { ok: false, error: '缺少要确认的记录' }

  const { items: all } = readIndex()
  const byId = new Map(all.map((it) => [it.id, it]))
  let changed = 0
  const missing = []

  for (const req of list) {
    const it = byId.get(String(req && req.id))
    if (!it) { missing.push(req && req.id); continue }
    const brand = String((req && req.brand) || '').trim()
    if (!['爱屿', '世家', '住德', '其他'].includes(brand)) {
      missing.push((req && req.id) + '(' + brand + ')')
      continue
    }
    it.brand = brand
    it.brandSource = 'manual'
    it.brandConfirmed = true
    if (req.note !== undefined) it.brandNote = String(req.note)
    it.confirmedAt = new Date().toISOString()
    changed++
  }

  if (changed) writeIndex(all)
  return { ok: true, changed, missing, total: all.length }
}

/** 待确认品牌的记录列表（面板「待确认」筛选用）。 */
function brandReviewQueue() {
  const { items } = readIndex()
  const list = items.filter((it) => {
    if (!ART_EXTS.has(String(it.ext || '').toLowerCase())) return false
    if (isExcluded(it.workspace, it.type, it.file, it.brand, it.path)) return false
    return needsBrandReview(it)
  })
  const bySource = {}
  for (const it of list) {
    const k = it.brandSource || '(空)'
    bySource[k] = (bySource[k] || 0) + 1
  }
  return { ok: true, count: list.length, bySource, items: list }
}

/* ---------------- 移除：只摘索引 ---------------- */`,
}])

/* ========== 4. 查询支持 review 过滤 ========== */

patch('lib/index.mjs', [{
  id: 'query-review-filter',
  old: `  // 默认只看终版；drafts=1 才把过程稿也带出来
  const withDrafts = params.get('drafts') === '1'`,
  new: `  // 默认只看终版；drafts=1 才把过程稿也带出来
  const withDrafts = params.get('drafts') === '1'
  // review=1 只给品牌证据弱的（需要人工确认）
  const onlyReview = params.get('review') === '1'`,
}])

patch('lib/index.mjs', [{
  id: 'query-review-apply',
  old: `    if (!withDrafts && it.isDraft === true) return false`,
  new: `    if (!withDrafts && it.isDraft === true) return false
    if (onlyReview && !needsBrandReview(it)) return false`,
}])

/* 返回里带上待确认计数，面板能显示角标 */
patch('lib/index.mjs', [{
  id: 'query-review-count',
  old: `  const finals = imgs.filter((it) => it.isDraft !== true)`,
  new: `  const finals = imgs.filter((it) => it.isDraft !== true)
  const reviewCount = imgs.filter((it) => needsBrandReview(it)).length`,
}])

patch('lib/index.mjs', [{
  id: 'query-review-return',
  old: `    count: list.length,
    total: imgs.length,
    finals: finals.length,
    drafts: imgs.length - finals.length,`,
  new: `    count: list.length,
    total: imgs.length,
    finals: finals.length,
    drafts: imgs.length - finals.length,
    review: reviewCount,`,
}])

/* ========== 5. 路由 ========== */

patch('lib/index.mjs', [{
  id: 'routes-confirm-queue',
  old: `            const WRITE_ROUTES = ['/dsh-ziliao/archive', '/dsh-ziliao/scan', '/dsh-ziliao/visual', '/dsh-ziliao/remove', '/dsh-ziliao/purge', '/dsh-ziliao/gc']`,
  new: `            // 待确认品牌队列
            if (pathname === '/dsh-ziliao/review') {
              if (req.method === 'GET') { send(res, 200, brandReviewQueue()); return }
              send(res, 405, { error: '用 POST /confirm 提交确认结果' })
              return
            }

            const WRITE_ROUTES = ['/dsh-ziliao/archive', '/dsh-ziliao/scan', '/dsh-ziliao/visual', '/dsh-ziliao/remove', '/dsh-ziliao/purge', '/dsh-ziliao/gc', '/dsh-ziliao/confirm']`,
}])

patch('lib/index.mjs', [{
  id: 'route-confirm-dispatch',
  old: `            if (pathname === '/dsh-ziliao/gc') { send(res, 200, gcThumbs()); return }`,
  new: `            if (pathname === '/dsh-ziliao/gc') { send(res, 200, gcThumbs()); return }
            if (pathname === '/dsh-ziliao/confirm') { send(res, 200, confirmBrand(body)); return }`,
}])

/* ========== 6. 导出 ========== */

patch('lib/index.mjs', [{
  id: 'export-confirm',
  old: `  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb, revealInExplorer,`,
  new: `  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb, revealInExplorer,
  confirmBrand, brandReviewQueue, inferBrandWithSource, needsBrandReview,`,
}])

/* ========== 落盘 ========== */
let total = 0
for (const [file, st] of byFile) {
  if (st.before === st.after) { console.log('  - 无变化：', file); continue }
  if (dry) {
    console.log('  [dry]', file, '→', st.ids.length, '处:', st.ids.join(', '))
    total += st.ids.length
    continue
  }
  writeFileSync(st.path, st.after, 'utf8')
  if (readFileSync(st.path, 'utf8') !== st.after) throw new Error('回读不一致：' + file)
  total += st.ids.length
  console.log('  ✅', file, '→', st.ids.length, '处:', st.ids.join(', '))
}
console.log(dry ? '\n[dry] 共 ' + total + ' 处待执行' : '\n共应用 ' + total + ' 处，回读一致')
