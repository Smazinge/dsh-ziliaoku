/**
 * 资料库宿主侧。
 *
 * 职责：给「资料库」面板与 AI 工具提供本机索引读写 + 原图直出。
 *
 *   GET  /dsh-ziliaoku/index    → { items, brands, types, count }
 *   POST /dsh-ziliaoku/archive  → AI 定稿登记一条（按路径去重）
 *   POST /dsh-ziliaoku/scan     → 扫各工作区成品目录，补录历史文件
 *   POST /dsh-ziliaoku/remove   → 只从索引移除，不动磁盘文件
 *   GET  /dsh-ziliaoku/file     → 原图直出（带白名单校验）
 *
 * 设计约束（用户已拍板）：
 *   1. 只登记路径，原文件原地不动 —— 本插件从不移动/复制/删除产物。
 *   2. AI 主动调用 + 扫描兜底 —— 定稿时 ziliao_archive 精确登记；
 *      scan 把历史遗留的成品目录一次性捞进来。
 *
 * 索引只存本机 H:\DSH\space\资料库\index.json，不跨设备同步。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, realpathSync } from 'node:fs'
import { copyFileSync, createReadStream, readdirSync, unlinkSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { createWorkspaceBindings } from './workspace-bindings.mjs'
import { createKnowledge } from './knowledge.mjs'
import { DOC_EXTS, readDocText } from './doc-text.mjs'
import { LEGACY_EXTS, readText } from './read-text.mjs'

export const name = 'dsh-ziliaoku'

// 旧数据目录：只用于首次启动的一次性迁移，别人装到别的机器上这个路径不存在，
// 迁移检查会自然跳过；需要时可用 env 指向自己的旧目录。
const LEGACY_ROOT = String(process.env.DSH_ZILIAOKU_LEGACY_HOME || 'H:/DSH/space/资料库')
function copyTree(src, dst) {
  let entries
  try { entries = readdirSync(src, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    const s = join(src, e.name), d = join(dst, e.name)
    try {
      if (e.isDirectory()) { mkdirSync(d, { recursive: true }); copyTree(s, d) }
      else if (!existsSync(d)) copyFileSync(s, d)
    } catch {}
  }
}
function pickRoot() {
  const env = process.env.DSH_ZILIAOKU_HOME
  if (env && String(env).trim()) return String(env).trim().replace(/\\/g, '/')
  const next = join(homedir(), '.dsh', 'ziliaoku').replace(/\\/g, '/')
  // 首次启动：把旧 space 数据复制到新目录（旧数据保留不动），之后读写都在新目录
  if (!existsSync(`${next}/index.json`) && existsSync(`${LEGACY_ROOT}/index.json`)) {
    mkdirSync(next, { recursive: true })
    copyTree(LEGACY_ROOT, next)
  }
  return next
}
const ROOT = pickRoot()
const INDEX_FILE = `${ROOT}/index.json`
const VISUAL_FILE = `${ROOT}/visual.json`
let registeredWorkspaces = null
let visualRunPromise = null
let visualBrandClassifier = null
let agentVisionProbe = null

const readIndexState = { fingerprint: '', snapshot: null }
let queryDerivedCache = null
function indexFingerprint() {
  try {
    const st = statSync(INDEX_FILE)
    return `${st.size}:${st.mtimeMs}:${st.ctimeMs}`
  } catch (error) {
    if (error && error.code === 'ENOENT') return 'missing'
    throw error
  }
}

/** 工作区根：env 显式指定 > 注册表工作区路径的公共父目录 > 兼容旧值。
 *  不再写死到作者本机盘符，别人装到任意盘/任意 home 都能跟随。 */
function commonRoot(paths) {
  const norm = paths.map((p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')).filter(Boolean)
  if (!norm.length) return null
  const parts = norm.map((p) => p.split('/'))
  const out = []
  for (let i = 0; i < parts[0].length; i++) {
    const seg = parts[0][i]
    if (parts.every((s) => s.length > i && s[i].toLowerCase() === seg.toLowerCase())) out.push(seg)
    else break
  }
  // 至少盘符 + 一层目录，避免公共根退化成盘符根
  return out.length >= 2 ? out.join('/') : null
}
function getSpace() {
  const env = process.env.DSH_ZILIAOKU_SPACE
  if (env && String(env).trim()) return String(env).trim().replace(/\\/g, '/')
  try {
    const rows = typeof registeredWorkspaces === 'function' ? registeredWorkspaces() : null
    if (Array.isArray(rows) && rows.length) {
      const root = commonRoot(rows.map((w) => w && w.path))
      if (root) return root
    }
  } catch {}
  return 'H:/DSH/space'
}

const workspaceBindings = createWorkspaceBindings({
  root: ROOT, readIndex, writeIndex,
  listRegistered: () => {
    if (!registeredWorkspaces) throw new Error('宿主工作区服务尚未就绪，请稍后重试')
    return registeredWorkspaces()
  },
})

/** 返工记录与规则库：真源是用户配置的 Obsidian 仓库，路径只来自配置与工作区注册表。 */
const knowledge = createKnowledge({
  root: ROOT,
  listWorkspaces: () => {
    if (typeof registeredWorkspaces === 'function') return registeredWorkspaces()
    return []
  },
})

/**
 * 「资料来源」里勾选的工作区（给建目录用）。
 * 没配过绑定时 snapshot 默认把所有注册工作区都算 bound，行为与从前一致；
 * 配过之后只返回用户勾的那些，避免给没勾的工作区乱建目录。
 */
function selectedWorkspacesForDirs() {
  const snap = workspaceBindings.snapshot()
  return (snap.workspaces || []).filter((w) => w.bound && w.path)
}

/** 终稿判定脚本与 Python 解释器。 */
const HERE = dirname(fileURLToPath(import.meta.url))
const VISUAL_SCRIPT = resolve(HERE, '..', 'scripts', 'visual-final.py')
const THUMB_SCRIPT = resolve(HERE, '..', 'scripts', 'thumb.py')
const THUMB_DIR = `${ROOT}/thumbs`
const PYTHON_CANDIDATES = [
  ...(process.env.DSH_ZILIAOKU_PYTHON ? [process.env.DSH_ZILIAOKU_PYTHON] : []),
  join(homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
  join(homedir(), '.dsh', 'cangjie', 'runtime', 'python-3.13.12', 'python.exe'),
  'python',
]

/** 允许面板读取原图的根目录（防路径穿越）。 */
function getAllowedRoots() {
  const extra = String(process.env.DSH_ZILIAOKU_ALLOWED_ROOTS || '').split('|').map((s) => s.trim()).filter(Boolean)
  return [getSpace(), 'H:/资料库', 'H:/模板', ...extra]
}

/** 成品目录命名在各工作区不统一，这里穷举见过的写法。 */
const OUTPUT_DIR_NAMES = ['成品', '01_成品', '成品海报', '成品图', '定稿']

/**
 * 参与索引的产物类型。
 *
 * 图片：jpeg / jpg / png / gif。
 * 文档：md / txt / docx / xlsx / pptx —— 有正文可读，也能入库。
 * psd/ai 等工程文件体积大、无法在面板预览，一律不入库。
 */
const ART_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif'])

/** 可比画面的图片类型（终稿判定按画面走）。 */
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif'])

/** 文档类型：没有画面，靠正文。新格式自己就能读，老格式走转换器探测链。 */
const DOC_SET = new Set([...DOC_EXTS, ...LEGACY_EXTS])

/** 入库范围：图片 + 文档。 */
const INDEX_EXTS = new Set([...ART_EXTS, ...DOC_SET])

/**
 * 入库范围：三大品牌（爱屿 / 世家 / 住德）。
 *
 * 用户 2026-12-11 14:45 拍板：改成三大品牌都收。
 * 起因：面板上有了「待确认品牌」流程，人工确认成「世家」或「住德」之后，
 * 那张图必须留在库里 —— 若白名单只放爱屿，确认动作等于把图删掉，逻辑自相矛盾。
 *
 * 早上的口径是「世家住德的不要，爱屿的要」，已被这条取代。
 *
 * 仍然用**白名单**（而不是黑名单），继续不收：
 *   - 郑州地铁 IP（郑小铁、铁小锤）—— 不属三大品牌
 *   - 认不出品牌的活动海报/节日节气 —— brand 落到「其他」
 *   - 早报这类流水线产物 —— 见 EXCLUDED_WORKSPACES / EXCLUDED_TYPES
 * 新增品牌或识别不出的文件，默认仍然不入库。
 */
const ALLOWED_BRANDS = new Set(['爱屿', '世家', '住德'])

/** 整类排除的工作区（早报是每天更新的流水线产物，一天两张、长期累积）。 */
const EXCLUDED_WORKSPACES = new Set(['早报', '爱屿早报'])
/**
 * 整类排除的产物类型。
 *
 *   早报  —— 一天两张长期累积，会把真正值得回看的作品淹掉
 *   签约海报 —— 2026-12-11 用户要求「签约类的过滤掉」，
 *              该品类共 17 条（爱屿 6 + 早期住德旧模板 11），整体不收
 */
const EXCLUDED_TYPES = new Set(['早报', '签约海报'])

/** 判断一条记录是否属于被排除的类别。 */
function isExcluded(workspace, type, file, brand, fullPath) {
  if (EXCLUDED_WORKSPACES.has(String(workspace || ''))) return true
  if (EXCLUDED_TYPES.has(String(type || ''))) return true
  // 白名单：只留三大品牌。
  // 文档没有品牌概念（md / docx / xlsx / pptx），按工作区与类型收录；
  // 否则新加的文档能力会因为认不出品牌而一条都进不来。
  const ext = extname(String(file || '')).toLowerCase()
  if (!DOC_SET.has(ext) && !ALLOWED_BRANDS.has(String(brand || ''))) return true
  // 文件名兜底：早报-2026-12-11-01.jpg / 爱屿早报-2026-12-11.png
  if (/(^|[/\\-])爱屿早报|^早报[-_]/.test(String(file || ''))) return true
  // 逐帧 PNG 与预览目录：GIF 工作区 成品/_预览/ 下是动画导出的帧序列，
  // 不是交付物。collectFiles 只挡新扫描，存量记录要在这里一并挡掉。
  const p = String(fullPath || '').replace(/\\/g, '/')
  if (/\/_预览\/|\/_preview\//i.test(p)) return true
  if (/[-_]逐帧(\.|$)/.test(String(file || ''))) return true
  return false
}

/** 工作区名 → 品牌。 */
const BRAND_BY_WORKSPACE = [
  [/爱屿/, '爱屿'],
  [/世家/, '世家'],
  [/住德/, '住德'],
  [/区域/, '住德'],
  [/经纪人/, '住德'],
]

/** 工作区名 → 类型。 */
const TYPE_BY_WORKSPACE = [
  [/加盟/, '加盟海报'],
  [/招聘/, '招聘海报'],
  [/节日|节气/, '节日节气'],
  [/活动/, '活动海报'],
  [/五虎/, '五虎榜单'],
  [/主管/, '主管榜单'],
  [/TOP3|TOP5|前三/, '榜单'],
  [/早报/, '早报'],
  [/月报/, '月报'],
  [/转发语/, '转发语'],
  [/日精进/, '日精进'],
  [/公众号/, '公众号'],
  [/采访/, '采访脚本'],
  [/GIF|动图/, 'GIF动图'],
  [/IP/, 'IP形象'],
  [/签约/, '签约海报'],
  [/获客/, '获客海报'],
  [/日常海报/, '日常海报'],
]

function pad2(n) { return n < 10 ? '0' + n : '' + n }

function readIndex(options = {}) {
  const fresh = options.fresh === true
  const fingerprint = indexFingerprint()
  if (fingerprint === 'missing') {
    readIndexState.fingerprint = 'missing'
    readIndexState.snapshot = { items: [], updatedAt: null }
    return readIndexState.snapshot
  }
  if (!fresh && readIndexState.fingerprint === fingerprint && readIndexState.snapshot) return readIndexState.snapshot
  // Never disguise an unreadable or malformed index as an empty library. The
  // caller can surface the error and avoid writing a scan based on [] over it.
  const body = JSON.parse(readFileSync(INDEX_FILE, 'utf8'))
  if (!body || !Array.isArray(body.items)) throw new Error('索引格式无效；为保护原数据，已停止读取')
  readIndexState.fingerprint = fingerprint
  readIndexState.snapshot = { items: body.items, updatedAt: body.updatedAt || null }
  return readIndexState.snapshot
}

/**
 * Read-side wrapper for HTTP handlers: malformed/unreadable index is an error,
 * never a successful empty library.
 */
function safeReadIndex() {
  try { return { ok: true, ...readIndex() } }
  catch (error) { return { ok: false, error: String((error && error.message) || error) } }
}

function writeIndex(items) {
  mkdirSync(ROOT, { recursive: true })
  // A unique sibling temp file avoids concurrent writes sharing index.json.tmp.
  const tmp = `${INDEX_FILE}.${process.pid}.${randomUUID()}.tmp`
  const body = { items, updatedAt: new Date().toISOString() }
  try {
    writeFileSync(tmp, JSON.stringify(body, null, 2), { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, INDEX_FILE)
    const committedStat = statSync(INDEX_FILE)
    readIndexState.fingerprint = `${committedStat.size}:${committedStat.mtimeMs}:${committedStat.ctimeMs}`
    readIndexState.snapshot = body
    queryDerivedCache = null
    return body
  } catch (error) {
    try { unlinkSync(tmp) } catch (_e) {}
    throw error
  }
}

/** Build expensive all-index views once per immutable index snapshot. */
function queryDerived(items) {
  if (queryDerivedCache && queryDerivedCache.items === items) return queryDerivedCache
  const pool = items.filter((it) =>
    INDEX_EXTS.has(String(it.ext || '').toLowerCase()) &&
    !isExcluded(it.workspace, it.type, it.file, it.brand, it.path))
  const byBrand = new Map()
  const byTopic = new Map()
  for (const it of pool) {
    const brandKey = String(it.brand || '其他')
    const brandItems = byBrand.get(brandKey) || []
    brandItems.push(it)
    byBrand.set(brandKey, brandItems)
    if (!ART_EXTS.has(String(it.ext || '').toLowerCase()) || !it.topic) continue
    const key = `${it.sourceFolderId || it.sourceWorkspaceId || it.workspace || ''}|${it.brand || '其他'}|${it.topic}`
    const versions = byTopic.get(key) || []
    versions.push(it)
    byTopic.set(key, versions)
  }
  const finals = pool.filter((it) => it.isDraft !== true)
  const reviewCount = pool.filter((it) =>
    ART_EXTS.has(String(it.ext || '').toLowerCase()) && needsBrandReview(it)).length
  const countBy = (field, source) => {
    const counts = {}
    for (const it of source) {
      const key = it[field] || '其他'
      counts[key] = (counts[key] || 0) + 1
    }
    return counts
  }
  queryDerivedCache = {
    items, pool, byBrand, byTopic, finals, reviewCount,
    allBrands: countBy('brand', pool), allTypes: countBy('type', pool),
    finalBrands: countBy('brand', finals), finalTypes: countBy('type', finals),
  }
  return queryDerivedCache
}

// Clearing must never interpret a damaged/unreadable index as an empty one.
function clearIndexSnapshot() {
  const raw = existsSync(INDEX_FILE) ? readFileSync(INDEX_FILE, 'utf8') : null
  const body = raw === null ? { items: [] } : JSON.parse(raw)
  if (!body || !Array.isArray(body.items)) throw new Error('索引格式无效，拒绝清空；请先检查索引')
  return { raw, count: body.items.length, revision: createHash('sha256').update(raw === null ? 'missing-index' : 'index:' + raw).digest('hex') }
}

function clearIndex(payload) {
  if (!payload || payload.confirmed !== true) return { ok: false, error: '请确认清空全部索引（包括隐藏记录），原图和来源设置不变' }
  const before = clearIndexSnapshot()
  if (payload.revision !== before.revision) return { ok: false, conflict: true, error: '索引已变化，请重新核对条数后确认清空' }
  if (before.count === 0) return { ok: true, removed: 0, backupPath: null }
  const backupDir = join(ROOT, 'index-backups')
  mkdirSync(backupDir, { recursive: true })
  const backupPath = join(backupDir, 'before-clear-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.json')
  writeFileSync(backupPath, before.raw, { encoding: 'utf8', flag: 'wx' })
  if (readFileSync(backupPath, 'utf8') !== before.raw) throw new Error('索引备份校验失败，未执行清空')
  // Recheck after backup in case another process changed the index.
  if (clearIndexSnapshot().revision !== before.revision) return { ok: false, conflict: true, error: '备份期间索引发生变化，未执行清空', backupPath }
  writeIndex([])
  if (clearIndexSnapshot().count !== 0) throw new Error('清空后回读不为空，请检查索引；备份：' + backupPath)
  return { ok: true, removed: before.count, backupPath }
}

/** 路径统一成正斜杠，用于去重比较。 */
function keyOf(path) {
  return String(path || '').replace(/\\/g, '/').toLowerCase()
}

/**
 * 从文件名推断日期。按明确度依次匹配，避免把 6 位简写误读成四位数年份：
 *   1. 带分隔符：2026-12-11 / 2026.12.11 / 2026年12月11日 / 2026_12_11
 *   2. 8 位连写：20261211
 *   3. 6 位简写：200326 → 2020-03-26（仅 20~39 开头的两位年份）
 * 认不出返回空串，由调用方退到文件修改时间。
 */
function dateFromName(name) {
  const s = String(name)
  const ok = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31

  // 1. 带分隔符
  const sep = s.match(/(20\d{2})[-_.年](\d{1,2})[-_.月](\d{1,2})/)
  if (sep) {
    const [y, m, d] = [Number(sep[1]), Number(sep[2]), Number(sep[3])]
    if (ok(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`
  }
  // 2. 8 位连写
  const eight = s.match(/(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/)
  if (eight) return `${eight[1]}-${eight[2]}-${eight[3]}`
  // 3. 6 位简写（必须整段是 6 位数字，前后不接数字）
  const six = s.match(/(?<!\d)(2\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/)
  if (six) return `20${six[1]}-${six[2]}-${six[3]}`
  return ''
}

/**
 * 品牌素材目录：目录名本身就是权威归属。
 *
 * H:\资料库\品牌元素\{世家|住德|爱屿}\... —— 这个目录是按品牌物理分好的，
 * 素材文件名常常认不出品牌（`门店.png`、`店内.png` 两个品牌同名，
 * `TT Image 2.5_1793165716045_0.png` 这种机器名更是完全没线索），
 * 但只要落在某个品牌子目录下，归属就是确定的。
 *
 * 放在 BRAND_IN_TEXT 之前判定，优先级最高。
 */
const BRAND_ASSET_ROOT = /(^|\/)品牌元素\/(世家|住德|爱屿)(\/|$)/i

/** 文件名/路径里直接出现的品牌词，比工作区名更精确。 */
const BRAND_IN_TEXT = [
  [/世家/, '世家'],
  [/住德/, '住德'],
  [/爱屿/, '爱屿'],
  // 品牌 IP 名（依据各自提示词与档案确认归属）
  //   住德：小住、小德
  //   世家：小家家
  //   爱屿：心屿、小屿、小锁、小鹊、屿儿、屿灯、鹿屿、绒心
  //   郑州地铁：郑小铁、铁小锤 —— 不属三大品牌，记「其他」
  [/小住|小德/, '住德'],
  [/小家家/, '世家'],
  [/心屿|小屿|小锁|小鹊|屿儿|屿灯|鹿屿|绒心/, '爱屿'],
  [/郑小铁|铁小锤/, '其他'],
]

/**
 * 整个工作区只服务一个品牌时的归属。
 * 用于文件名和路径都不带品牌词、但工作区本身就是某品牌专属的情况。
 */
const BRAND_BY_WORKSPACE_EXCLUSIVE = {
  早报: '住德',      // 早报母版即住德地产早报
  月报: '住德',      // 月报是住德月度品牌月报
  爱屿早报: '爱屿',
  爱屿签约海报: '爱屿',
  爱屿获客海报: '爱屿',
  爱屿日常海报: '爱屿',
  爱屿公众号: '爱屿',
  爱屿海报转发语: '爱屿',
  爱屿早报转发语: '爱屿',
  住德加盟海报: '住德',
  住德月度五虎单张: '住德',
  住德月度五虎合集: '住德',
  住德月度经纪人TOP5: '住德',
  住德区域经纪人TOP3: '住德',
  世家月度五虎单张: '世家',
  世家月度五虎合集: '世家',
  世家主管合集: '世家',
}

/**
 * 推断品牌，按可信度依次尝试：
 *   1. 文件名里明写的品牌词（世家-大雪 / 住德-冬至）
 *   2. 所在目录路径里的品牌词（成品/世家/xxx.png）
 *   3. 工作区名（爱屿早报 → 爱屿）
 *   4. 工作区专属品牌（早报/月报 → 住德）
 * 都认不出才归「其他」——多品牌共用的工作区（节日节气/活动海报）属正常情况。
 */
/**
 * 品牌是从哪判断出来的。决定这条记录要不要人工确认。
 *
 *   asset-dir  品牌元素目录 -> 确定，不用确认
 *   filename   文件名里写了品牌词 -> 可靠，不用确认
 *   path       目录路径里带品牌词 -> 中等，一般可信
 *   workspace  只靠工作区名推 -> 弱，需要确认
 *   none       完全没证据 -> 需要确认
 */
function inferBrandWithSource(workspace, fullPath = '') {
  const norm = String(fullPath).replace(/\\/g, '/')
  const inAsset = norm.match(BRAND_ASSET_ROOT)
  if (inAsset) return { brand: inAsset[2], source: 'asset-dir' }

  const file = norm.split('/').pop() || ''
  for (const [re, brand] of BRAND_IN_TEXT) {
    if (re.test(file)) return { brand, source: 'filename' }
  }
  const dirPart = norm.replace(/\/[^/]*$/, '')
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
const REVIEW_EXEMPT_SOURCES = new Set([...STRONG_SOURCES])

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
  return !REVIEW_EXEMPT_SOURCES.has(src)
}

function inferBrand(workspace, fullPath = '') {
  const norm = String(fullPath).replace(/\\/g, '/')
  // 0. 品牌素材目录优先级最高：目录名就是权威归属（H:/资料库/品牌元素/<品牌>/）
  const inAsset = norm.match(BRAND_ASSET_ROOT)
  if (inAsset) return inAsset[2]

  const file = norm.split('/').pop() || ''
  for (const [re, brand] of BRAND_IN_TEXT) if (re.test(file)) return brand
  const dirPart = norm.replace(/\/[^/]*$/, '')
  for (const [re, brand] of BRAND_IN_TEXT) if (re.test(dirPart)) return brand
  for (const [re, brand] of BRAND_BY_WORKSPACE) if (re.test(workspace)) return brand
  if (BRAND_BY_WORKSPACE_EXCLUSIVE[workspace]) return BRAND_BY_WORKSPACE_EXCLUSIVE[workspace]
  return '其他'
}

/**
 * 从文档正文抽取唯一明确出现的品牌词。
 * 这是确定性文本线索，不是视觉模型：同时提到多品牌或没有明确名称时不猜。
 */
function inferDocumentBrand(text) {
  const value = String(text || '')
  return documentBrandMatches(value).length === 1 ? documentBrandMatches(value)[0] : ''
}

function documentBrandMatches(text) {
  const value = String(text || '')
  const found = new Set()
  for (const [re, brand] of BRAND_IN_TEXT) {
    if (brand !== '其他' && re.test(value)) found.add(brand)
  }
  return [...found]
}

/** Detect an explicitly named color label; never inspect pixels to guess a brand. */
function inferNamedColor(text) {
  const value = String(text || '')
  const blue = /(?:蓝色|蓝系|蓝版|蓝底|blue)/i.test(value)
  const orange = /(?:橙色|橙系|橙版|橙底|orange)/i.test(value)
  if (blue === orange) return ''
  return blue ? 'blue' : 'orange'
}

function brandForNamedColor(color) {
  return color === 'blue' ? '住德' : color === 'orange' ? '世家' : ''
}

/** 从工作区名推断类型。 */
function inferType(workspace) {
  for (const [re, type] of TYPE_BY_WORKSPACE) if (re.test(workspace)) return type
  return '其他'
}

/** 记录 id：按路径哈希，保证同一文件重复登记得到同一条。 */
function idOf(path) {
  const s = keyOf(path)
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0
  }
  return 'zl' + (h >>> 0).toString(36)
}

/** 组装一条索引记录；path 必须存在。 */
function makeRecord(input, inferredOverride) {
  const path = normalize(String(input.path || ''))
  const stat = statSync(path)
  const base = path.split(/[\\/]/).pop() || path
  const workspace = String(input.workspace || path.split(/[\\/]/).slice(-3, -2)[0] || '')
  const date = String(input.date || '') || dateFromName(base) ||
    `${stat.mtime.getFullYear()}-${pad2(stat.mtime.getMonth() + 1)}-${pad2(stat.mtime.getDate())}`
  const inferred = inferredOverride || inferBrandWithSource(workspace, path)
  const colorText = `${base} ${String(input.title || '')}`
  const visualColor = /(?:^|[-_\s])(?:蓝色|蓝系|蓝版|蓝底|blue)(?=$|[-_\s])/i.test(colorText)
    ? 'blue'
    : /(?:^|[-_\s])(?:橙色|橙系|橙版|橙底|orange)(?=$|[-_\s])/i.test(colorText)
      ? 'orange'
      : ''
  return {
    id: idOf(path),
    title: String(input.title || base.replace(/\.[^.]+$/, '')),
    path: path.replace(/\\/g, '/'),
    file: base,
    ext: extname(base).toLowerCase(),
    brand: String(input.brand || '') || inferred.brand,
    // 品牌从哪来的：决定要不要人工确认
    brandSource: String(input.brand || '') ? 'explicit' : inferred.source,
    ...(inferred.source === 'document-text' ? { brandEvidence: 'document-text' } : {}),
    ...(visualColor ? { visualColor } : {}),
    // 人工确认过的记录不再进待确认队列
    brandConfirmed: input.brandConfirmed === true,
    brandNote: String(input.brandNote || ''),
    type: String(input.type || '') || inferType(workspace),
    workspace,
    ...(input.sourceFolderId ? { sourceFolderId: String(input.sourceFolderId) } : {}),
    ...(input.sourceWorkspaceId ? { sourceWorkspaceId: String(input.sourceWorkspaceId) } : {}),
    date,
    tags: Array.isArray(input.tags) ? input.tags.filter(Boolean).map(String) : [],
    note: String(input.note || ''),
    size: stat.size,
    mtime: stat.mtime.toISOString(),
    source: String(input.source || 'ai'),
    // AI 显式登记的默认当终版；扫描进来的先按路径判，再按版本号分组修正
    isDraft: input.isDraft === true ? true : (input.source === 'ai' ? false : isDraftByPath({ file: base, path })),
    addedAt: new Date().toISOString(),
  }
}

/* ---------------- 终版判定 ---------------- */

/** 目录名里出现这些词，整个目录都是过程产物。 */
const DRAFT_DIR = /(^|[\\/_])(_过程文件|过程文件|历史版本|废弃|试稿|_work|_preview|_预览|预览|frames?|_bak|备份|历史|old|tmp|临时)/i

/** 文件名里出现这些词，是明确的终版标记（优先级最高）。 */
const FINAL_MARK = /(定稿|终版|终稿|final|已交付|交付版)/i

/** 文件名里出现这些词，是明确的过程标记。 */
const DRAFT_MARK = /(-工作\.|_工作|备选-|-备选|过程|测试|试稿|未贴标|预览|preview|草稿|draft|样例|示例|smoke|[-_]逐帧|[-_]?frame[-_]?\d+|逐帧$)/i

/** 文件名里的版本号：-v2 / _v3 / V2 */
const VERSION = /[-_ ]?[vV](\d{1,2})(?![0-9])/i

/**
 * 判断一条记录是不是过程稿。
 *
 * 规则按可信度：
 *   1. 带「定稿/终版/final」→ 一定是终版
 *   2. 路径落在过程目录（_过程文件/历史版本/废弃/试稿）→ 过程稿
 *   3. 文件名带过程标记（-工作/备选/测试/未贴标…）→ 过程稿
 *   4. 带版本号：由 resolveVersions 按基名分组判定，见下
 */
function isDraftByPath(item) {
  if (FINAL_MARK.test(item.file)) return false
  if (DRAFT_DIR.test(item.path)) return true
  if (DRAFT_MARK.test(item.file)) return true
  return false
}

/** 去掉扩展名和版本号后的基名，用于把同一产物的多个版本归到一组。 */
function baseNameOf(file) {
  return String(file)
    .replace(/\.[^.]+$/, '')
    .replace(VERSION, '')
    .replace(/[-_ ]+$/, '')
    .trim()
    .toLowerCase()
}

/**
 * 按基名分组处理版本号：同组里有多个版本时，
 * 只有最高版本（或带定稿标记的那版）算终版，其余算过程稿。
 * 返回需要标记为过程稿的 id 集合。
 */
function draftIdsByVersion(items) {
  const groups = new Map()
  for (const it of items) {
    if (FINAL_MARK.test(it.file)) continue
    if (!VERSION.test(it.file)) continue
    const key = baseNameOf(it.file) + '|' + (it.workspace || '')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(it)
  }

  const drafts = new Set()
  for (const list of groups.values()) {
    // 组内取最高版本号为终版
    let best = null
    let bestVer = -1
    for (const it of list) {
      const m = it.file.match(VERSION)
      const v = m ? Number(m[1]) : 0
      if (v > bestVer) { bestVer = v; best = it }
    }
    for (const it of list) {
      if (best && it.id === best.id) continue
      drafts.add(it.id)
    }
  }
  return drafts
}

/* ---------------- 归档：AI 定稿登记 ---------------- */

function archive(input) {
  const path = String((input && input.path) || '').trim()
  if (path === '') return { ok: false, error: '缺少 path' }
  if (!existsSync(path)) return { ok: false, error: '文件不存在：' + path }
  let stat
  try { stat = statSync(path) } catch (error) {
    return { ok: false, error: '读不到文件：' + String(error && error.message) }
  }
  if (!stat.isFile()) return { ok: false, error: '不是文件：' + path }

  const { items } = readIndex()
  const key = keyOf(path)
  const access = workspaceBindings.access(path)
  if (!access.ok) return access
  const record = makeRecord(access.workspace ? { ...input, workspace: access.workspace.name } : input)
  // 白名单前置：scan 与 query 都挡住了，登记这一层也挡一次，
  // 免得索引里攒下一堆面板永远看不到的脏记录（README 说的「双保险」）。
  if (isExcluded(record.workspace, record.type, record.file, record.brand, record.path)) {
    const isDoc = DOC_SET.has(String(record.ext || '').toLowerCase())
    return {
      ok: false,
      error: isDoc
        ? '不在收录范围（早报、签约海报这类整类排除的不收）：' + (record.type || '其他')
        : '不在收录范围（资料库收爱屿/世家/住德三品牌；早报、签约海报这类不收）：'
          + (record.brand || '其他') + ' / ' + (record.type || '其他'),
      rejected: { path: record.path, brand: record.brand, type: record.type },
    }
  }
  const existing = items.findIndex((it) => keyOf(it.path) === key)
  let action
  if (existing >= 0) {
    // 同一文件重复登记：保留首次 addedAt，其余字段按最新覆盖（可补标签/备注）
    record.addedAt = items[existing].addedAt || record.addedAt
    record.id = items[existing].id || record.id
    items[existing] = record
    action = 'updated'
  } else {
    items.unshift(record)
    action = 'created'
  }
  writeIndex(items)
  return { ok: true, action, item: record, total: items.length }
}

/* ---------------- 扫描：把历史成品补进来 ---------------- */

/** 递归收集一个目录下的产物文件。 */
function collectFiles(dir, depth = 0, out = []) {
  if (depth > 3) return out
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch (_error) { return out }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      // 中文写作 _预览，英文写作 _preview，两套都要挡：
      // GIF工作区的 成品/_预览/ 下全是动画导出的逐帧 PNG，不是交付物。
      if (/^(node_modules|\.git|_bak|\.bak|缓存|99_临时|_work|_preview|_预览|预览|frames?)$/i.test(entry.name)) continue
      collectFiles(full, depth + 1, out)
    } else if (entry.isFile()) {
      if (INDEX_EXTS.has(extname(entry.name).toLowerCase())) out.push(full)
    }
  }
  return out
}

/**
 * 只收某一层目录里的散落文件（不递归）。
 *
 * 工作区根层常有「采访脚本.md」这类文稿，成品目录只放图；
 * 递归整个工作区会把源码树、运行时目录全拉进来，所以只看根层。
 */
function collectRootFiles(dir, out = []) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch (_error) { return out }
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (DOC_SET.has(extname(entry.name).toLowerCase())) out.push(join(dir, entry.name))
  }
  return out
}

/**
 * 重算已有记录的品牌/类型。
 * 扫描入库的记录若当时没认出品牌（记成「其他」），在这里按最新的推断规则补正；
 * AI 登记过的记录不动（那些是人工/AI 明确给的值）。
 */
function reindex() {
  const { items } = readIndex()
  let fixed = 0
  for (const it of items) {
    if (it.source !== 'scan') continue
    const brand = inferBrand(it.workspace, it.path)
    const type = inferType(it.workspace)
    if (it.brand === '其他' && brand !== '其他') { it.brand = brand; fixed++ }
    if (it.type === '其他' && type !== '其他') { it.type = type; fixed++ }
  }
  if (fixed) writeIndex(items)
  return fixed
}

/** 全量重算（用于改了推断规则后强制刷新，AI 登记记录保持不动）。 */
function rebuild() {
  const { items } = readIndex()
  let fixed = 0

  // 第一轮：按路径规则 + 品牌/类型/日期
  for (const it of items) {
    if (it.source !== 'scan' || it.brandConfirmed === true || it.brandSource === 'manual') continue
    const brand = inferBrand(it.workspace, it.path)
    const type = inferType(it.workspace)
    const date = dateFromName(it.file)
    if (brand !== '其他' && it.brand !== brand) { it.brand = brand; fixed++ }
    if (type !== '其他' && it.type !== type) { it.type = type; fixed++ }
    if (date && it.date !== date) { it.date = date; fixed++ }
  }

  // 第二轮：终版判定交给画面判定（visual-final.py）。
  // 这里只做兜底：图片以外的产物（psd/ai/mp4/文档）无法比画面，
  // 仍按路径与版本号规则判；图片由 applyVisual 覆盖为真实判定结果。
  const imageRecs = items.filter((it) => it.source === 'scan' && IMG_EXT.has(it.ext))
  const nonImage = items.filter((it) => it.source === 'scan' && !IMG_EXT.has(it.ext))
  const drafts = draftIdsByVersion(nonImage)
  for (const it of nonImage) {
    const next = isDraftByPath(it) || drafts.has(it.id)
    if (it.isDraft !== next) { it.isDraft = next; fixed++ }
  }
  // 图片先全部按路径规则给个初值，等 applyVisual 用画面结果覆盖
  for (const it of imageRecs) {
    const next = isDraftByPath(it)
    if (it.isDraft !== next) { it.isDraft = next; fixed++ }
  }

  if (fixed) writeIndex(items)
  return fixed
}

/* ---------------- 画面终稿判定 ---------------- */

/** 找一个可用的 Python 解释器。 */
function findPython() {
  for (const p of PYTHON_CANDIDATES) {
    if (p === 'python') return p
    if (existsSync(p)) return p
  }
  return null
}

const BUNDLED_OCR_RUNTIME_DIR = resolve(HERE, '..', 'runtime', 'ocr-runtime')
const OCR_RUNTIME_DIR = join(ROOT, 'ocr-runtime')
const OCR_MODEL_DIR = join(ROOT, 'models', 'rapidocr-ppocrv4')
const OCR_SCRIPT = resolve(HERE, '..', 'scripts', 'ocr-brand.py')
const VISUAL_ENGINE_FILE = join(ROOT, 'visual-engine.json')

function readVisualEnginePref() {
  try {
    const raw = JSON.parse(readFileSync(VISUAL_ENGINE_FILE, 'utf8'))
    return ['auto', 'agent', 'ocr', 'rule'].includes(raw && raw.engine) ? raw.engine : 'auto'
  } catch { return 'auto' }
}

function saveVisualEnginePref(engine) {
  const value = ['auto', 'agent', 'ocr', 'rule'].includes(engine) ? engine : 'auto'
  try {
    mkdirSync(ROOT, { recursive: true })
    const tmp = `${VISUAL_ENGINE_FILE}.${process.pid}.${randomUUID()}.tmp`
    writeFileSync(tmp, JSON.stringify({ engine: value }, null, 2), { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, VISUAL_ENGINE_FILE)
    return { ok: true, visualEngine: value, preference: value }
  } catch (error) {
    return { ok: false, error: '保存识图引擎偏好失败：' + String((error && error.message) || error) }
  }
}

function activeOcrRuntimeDir() {
  const bundled = existsSync(join(BUNDLED_OCR_RUNTIME_DIR, 'rapidocr_onnxruntime'))
    && existsSync(join(BUNDLED_OCR_RUNTIME_DIR, 'onnxruntime'))
    && existsSync(join(BUNDLED_OCR_RUNTIME_DIR, 'cv2'))
  return bundled ? BUNDLED_OCR_RUNTIME_DIR : OCR_RUNTIME_DIR
}

function ocrRuntimeIsBundled() {
  return activeOcrRuntimeDir() === BUNDLED_OCR_RUNTIME_DIR
}

function ocrRuntimeReady() {
  try {
    const dir = activeOcrRuntimeDir()
    return !!findPython()
      && existsSync(OCR_SCRIPT)
      && existsSync(join(dir, 'rapidocr_onnxruntime'))
      && existsSync(join(dir, 'onnxruntime'))
      && existsSync(join(dir, 'cv2'))
  } catch (_e) {
    return false
  }
}

function runPythonCandidateScript(py, script, imagePath, timeoutMs = 60000) {
  const args = ['-X', 'utf8', script, '--image', imagePath]
  if (script === OCR_SCRIPT) {
    args.push('--runtime', activeOcrRuntimeDir())
    if (existsSync(join(OCR_MODEL_DIR, 'ch_PP-OCRv4_det_infer.onnx'))
      && existsSync(join(OCR_MODEL_DIR, 'ch_PP-OCRv4_rec_infer.onnx'))) {
      args.push('--model-dir', OCR_MODEL_DIR)
    }
  }
  const run = spawnSync(py, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
  if (run.error || run.status !== 0) {
    throw new Error((run.error && run.error.message) || (run.stderr || '').slice(-300) || ('脚本退出码 ' + run.status))
  }
  const raw = JSON.parse((run.stdout || '').trim().split('\n').filter(Boolean).pop() || '{}')
  if (raw.error) throw new Error(raw.error)
  return raw
}

let ocrInstallPromise = null

function spawnCollect(command, args, timeoutMs = 600000) {
  return new Promise((resolveRun) => {
    let out = ''
    let err = ''
    let child
    try {
      child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolveRun({ ok: false, error: String((error && error.message) || error) })
      return
    }
    const timer = setTimeout(() => { try { child.kill() } catch (_e) {} resolveRun({ ok: false, error: '安装超时' }) }, timeoutMs)
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); if (out.length > 8000) out = out.slice(-4000) })
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); if (err.length > 8000) err = err.slice(-4000) })
    child.on('error', (error) => { clearTimeout(timer); resolveRun({ ok: false, error: String((error && error.message) || error) }) })
    child.on('close', (code) => { clearTimeout(timer); resolveRun({ ok: code === 0, code, error: code === 0 ? '' : (err || out).slice(-1200) }) })
  })
}

/**
 * 把 PP-OCRv4 所需依赖装到插件自己的数据目录（不改系统 Python）。
 * 用 opencv-python-headless + --no-deps，避免拉起 CUDA 或与系统包冲突。
 */
async function installOcrRuntime() {
  if (ocrRuntimeReady()) return { ok: true, already: true }
  if (ocrInstallPromise) return ocrInstallPromise
  ocrInstallPromise = (async () => {
    const py = findPython()
    if (!py) return { ok: false, error: '找不到 DSH 自带的 Python 解释器，无法安装 OCR 运行时' }
    mkdirSync(OCR_RUNTIME_DIR, { recursive: true })
    const packages = [
      'rapidocr_onnxruntime==1.4.4', 'onnxruntime>=1.7.0', 'numpy<3.0.0,>=1.19.5',
      'opencv-python-headless>=4.5.1.48', 'pyclipper>=1.2.0', 'six>=1.15.0',
      'Shapely!=2.0.4,>=1.7.1', 'PyYAML', 'Pillow', 'tqdm', 'flatbuffers', 'packaging', 'protobuf', 'colorama',
    ]
    const result = await spawnCollect(py, [
      '-m', 'pip', 'install', '--disable-pip-version-check', '--no-deps',
      '--target', OCR_RUNTIME_DIR, ...packages,
    ], 600000)
    if (!result.ok) return { ok: false, error: 'OCR 运行时安装失败：' + (result.error || 'pip 退出码 ' + result.code) }
    if (!ocrRuntimeReady()) return { ok: false, error: 'OCR 运行时安装完成但校验未通过，请检查插件数据目录 ocr-runtime' }
    return { ok: true, installed: true, dir: OCR_RUNTIME_DIR, hint: 'OCR 运行时已就绪（rapidocr_onnxruntime 1.4.4 自带 PP-OCRv4 模型）' }
  })().finally(() => { ocrInstallPromise = null })
  return ocrInstallPromise
}

/**
 * 跑 visual-final.py，按「画面 + 时间链」判终稿。
 *
 * 口径（用户 2026-12-11 拍板）：每个主题每个品牌只留最后一张。
 * 时间优先取文件名内嵌的真实出图时间 —— 实测 569 张里 453 张被拷贝过，
 * mtime 会全部压成拷贝时刻，不能作为「最后画面」的依据。
 *
 * 返回 { ok, finals, drafts, applied }；Python 缺席时降级为不判定，不报错中断。
 */
function runVisual() {
  if (visualRunPromise) return visualRunPromise
  visualRunPromise = runVisualOnce().finally(() => { visualRunPromise = null })
  return visualRunPromise
}

const visualBrandReviewDirs = { fingerprint: '', dirs: [] }
const visualCandidateStore = join(ROOT, 'visual-brand-candidates.json')
function brandReviewDirsForVisual() {
  const rows = ['H:/资料库/品牌元素/住德', 'H:/资料库/品牌元素/世家', 'H:/资料库/品牌元素/爱屿']
  const fingerprint = rows.map((row) => {
    try {
      const st = statSync(row)
      return `${row}:${st.mtimeMs}:${st.ctimeMs}`
    } catch { return `${row}:missing` }
  }).join('|')
  if (fingerprint !== visualBrandReviewDirs.fingerprint) {
    visualBrandReviewDirs.fingerprint = fingerprint
    visualBrandReviewDirs.dirs = rows.filter((row) => existsSync(row) && statSync(row).isDirectory())
  }
  return visualBrandReviewDirs.dirs
}

const VISUAL_CATEGORY_VALUES = new Set([
  '加盟海报', '招聘海报', '活动海报', '节日节气', '五虎榜单', '主管榜单', '签约海报',
  '获客海报', '日常海报', 'GIF动图', 'IP形象', '公众号', '采访脚本', '转发语',
  '日精进', '早报', '月报', '榜单',
])

function validVisualCandidate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const brand = ['住德', '世家', '爱屿', '其他', '未知'].includes(value.brand) ? value.brand : null
  const color = ['蓝色', '橙色', '红色', '绿色', '白色', '黑色', '黄色', '紫色', '其他', '未知'].includes(value.color) ? value.color : null
  const category = VISUAL_CATEGORY_VALUES.has(value.category) ? value.category : '未知'
  const confidence = Number(value.confidence)
  if (!brand && !color) return null
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null
  return {
    brand: brand || '未知',
    color: color || '未知',
    category,
    confidence: Math.round(confidence * 100) / 100,
    reason: String(value.reason || '').slice(0, 300),
  }
}

function chooseVisualEngine(preference, available = {}) {
  if (['agent', 'ocr', 'rule'].includes(preference)) return preference
  // auto 只在本机免费引擎里选；Agent 云端计费通道永不自动启用。
  if (available.ocr) return 'ocr'
  return 'rule'
}

/** 是否需要在 visual-setup 里探测 Agent 模型能力；只有显式选 agent 才需要。 */
function shouldProbeAgent(preference) {
  return preference === 'agent'
}

function applyVisualCandidateResult(results, snapshotItems = null) {
  const original = Array.isArray(snapshotItems) ? snapshotItems : readIndex().items
  const byId = new Map(original.map((it) => [String(it.id), it]))
  return results.map((row) => {
    const item = byId.get(String(row && row.id))
    if (!item || !row || !row.candidate) return row
    return {
      id: item.id,
      title: item.title,
      path: item.path,
      workspace: item.workspace,
      currentBrand: item.brand,
      brandSource: item.brandSource || 'none',
      candidate: row.candidate,
    }
  })
}

async function classifyVisualBrand(args = {}) {
  // auto = OCR 文字识别优先，不可用时落到颜色规则；Agent 图片模型必须显式选择。
  let agentReady = false
  if (visualBrandClassifier && agentVisionProbe) {
    try { agentReady = (await agentVisionProbe()).supportsImage === true } catch { agentReady = false }
  }
  const engineArg = args && args.engine
  const preferred = ['auto', 'agent', 'ocr', 'rule'].includes(engineArg)
    ? engineArg
    : readVisualEnginePref()
  const ocrReady = (preferred === 'ocr' || preferred === 'auto') ? ocrRuntimeReady() : false
  const engine = chooseVisualEngine(preferred, { ocr: ocrReady, agent: agentReady })
  if (engine === 'agent' && !visualBrandClassifier) {
    return { ok: false, error: '当前 Agent 没有图片模型能力：可改用 OCR 文字识别或颜色规则识别' }
  }
  if (engine === 'agent' && agentReady !== true) {
    return { ok: false, error: '当前默认模型不支持图片输入：请改用 OCR 文字识别或颜色规则' }
  }
  if (engine === 'ocr' && !ocrReady) {
    return { ok: false, error: 'OCR 运行时未安装（rapidocr_onnxruntime + onnxruntime）；请先安装 OCR 运行时或改用颜色规则识别' }
  }
  if (!Array.isArray(args.ids) || args.ids.length === 0) return { ok: false, error: '必须明确指定要识别的图片 id；此操作不会批量扫描' }
  const limit = Math.max(1, Math.min(8, Number(args.limit) || 4))
  const snapshot = safeReadIndex()
  if (!snapshot.ok) return { ok: false, error: snapshot.error }
  const requested = new Set(args.ids.map(String))
  const available = snapshot.items.filter((it) => {
    if (it.source === 'ai' || it.brandConfirmed === true || !['path', 'workspace', 'none', ''].includes(it.brandSource || '')) return false
    if (!IMG_EXT.has(String(it.ext || '').toLowerCase())) return false
    if (requested && !requested.has(String(it.id))) return false
    try {
      const path = resolve(it.path)
      const source = workspaceBindings.snapshot()
      const binding = workspaceBindings.access(path)
      if (!binding.ok) return false
      const allowedRoots = (source.workspaces || []).filter((row) => row.bound && row.available && row.path).map((row) => row.path)
        .concat((source.folders || []).filter((row) => row.available).map((row) => row.path))
      const real = realpathSync(path)
      const insideSelected = allowedRoots.some((root) => {
        const rel = relative(realpathSync(root), real)
        return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
      })
      return insideSelected && statSync(real).isFile()
    } catch { return false }
  }).filter((it) => requested.has(String(it.id))).slice(0, limit)
  const results = []
  for (const item of available) {
    try {
      let raw
      let usedEngine = engine
      if (engine === 'rule') {
        const py = findPython()
        if (!py) throw new Error('找不到可用 Python 解释器，无法用颜色规则识别')
        const script = resolve(HERE, '..', 'scripts', 'brand-color.py')
        raw = runPythonCandidateScript(py, script, item.path, 30000)
      } else if (engine === 'ocr') {
        const py = findPython()
        if (!py) throw new Error('找不到可用 Python 解释器，无法执行 OCR')
        raw = runPythonCandidateScript(py, OCR_SCRIPT, item.path)
        if ((raw.brand || '未知') === '未知' && (raw.category || '未知') === '未知') {
          // OCR 没找到可用文字时，退回颜色弱线索（仍只给候选）
          try {
            const colorRaw = runPythonCandidateScript(py, resolve(HERE, '..', 'scripts', 'brand-color.py'), item.path, 30000)
            if (colorRaw.brand && colorRaw.brand !== '未知') {
              raw = { ...colorRaw, category: '未知' }
              usedEngine = 'rule'
            }
          } catch { /* 颜色兜底失败不覆盖 OCR 原始结果 */ }
        }
      } else {
        raw = await visualBrandClassifier(item, { signal: args.signal })
      }
      const candidate = validVisualCandidate(raw)
      if (!candidate) {
        results.push({ id: item.id, ok: false, error: '模型返回格式无效或置信度缺失' })
        continue
      }
      results.push({ id: item.id, candidate: { ...candidate, engine: usedEngine } })
    } catch (error) {
      results.push({ id: item.id, ok: false, error: String((error && error.message) || error) })
    }
  }
  const candidates = applyVisualCandidateResult(results, snapshot.items)
  return { ok: true, analyzed: candidates.filter((row) => row.candidate).length, skipped: Math.max(0, requested.size - available.length), candidates }
}

function readVisualBrandCandidates() {
  try {
    const raw = JSON.parse(readFileSync(visualCandidateStore, 'utf8'))
    return Array.isArray(raw.items) ? raw.items : []
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    throw new Error('视觉候选文件损坏；拒绝覆盖：' + String((error && error.message) || error))
  }
}

function storeVisualBrandCandidates(candidates) {
  const prior = readVisualBrandCandidates()
  const byId = new Map(prior.map((row) => [String(row.id), row]))
  for (const row of candidates) if (row && row.id && row.candidate) byId.set(String(row.id), row)
  const tmp = `${visualCandidateStore}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), items: [...byId.values()] }, null, 2), { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, visualCandidateStore)
  } catch (error) {
    try { unlinkSync(tmp) } catch (_e) {}
    throw error
  }
  return [...byId.values()]
}

function confirmVisualBrand(payload = {}) {
  const id = String(payload.id || '')
  const brand = String(payload.brand || '')
  if (!id || !['住德', '世家', '爱屿', '其他'].includes(brand)) return { ok: false, error: '需要候选记录 id 与明确品牌确认' }
  const candidates = readVisualBrandCandidates()
  const candidate = candidates.find((row) => String(row.id) === id)
  if (!candidate) return { ok: false, error: '没有这条视觉候选；请先显式运行识别' }
  const category = payload.type && VISUAL_CATEGORY_VALUES.has(String(payload.type)) ? String(payload.type) : undefined
  // Only this explicit operation commits the label; model output itself is never authoritative.
  const suggestion = [candidate.candidate.brand, candidate.candidate.category, candidate.candidate.color].filter((value) => value && value !== '未知').join('/')
  const result = confirmBrand({ id, brand, ...(category ? { type: category } : {}), note: `用户确认视觉候选（模型建议：${suggestion}；置信度 ${candidate.candidate.confidence}）` })
  if (!result.ok) return result
  const next = candidates.filter((row) => String(row.id) !== id)
  const tmp = `${visualCandidateStore}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), items: next }, null, 2), { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, visualCandidateStore)
  } catch (error) {
    try { unlinkSync(tmp) } catch (_e) {}
    return { ok: false, error: '品牌已确认，但视觉候选清理失败：' + String((error && error.message) || error) }
  }
  return { ...result, candidateRemoved: true }
}

async function runVisualOnce() {
  const py = findPython()
  if (!py) return { ok: false, error: '找不到 Python 解释器', degraded: true }
  if (!existsSync(VISUAL_SCRIPT)) return { ok: false, error: '缺少脚本 ' + VISUAL_SCRIPT, degraded: true }
  if (!existsSync(INDEX_FILE)) return { ok: false, error: '还没有索引，先扫描', degraded: true }

  const source = safeReadIndex()
  if (!source.ok) return { ok: false, error: '索引读取失败，未开始终稿判定：' + source.error }
  const stagedIndex = `${INDEX_FILE}.${process.pid}.${randomUUID()}.visual.json`
  let result
  try {
    const stageItems = source.items.map((it) => {
      if (it.source === 'ai' || it.brandConfirmed === true || ['filename', 'asset-dir', 'document-text', 'manual'].includes(it.brandSource)) return it
      const absPath = resolve(String(it.path || ''))
      const brandDir = brandReviewDirsForVisual().find((dir) => {
        const relToBrand = relative(resolve(dir), absPath)
        return relToBrand !== '' && relToBrand !== '..' && !relToBrand.startsWith('..' + sep) && !isAbsolute(relToBrand)
      })
      if (!brandDir) return it
      const brand = brandDir.split(/[\\/]/).filter(Boolean).pop()
      if (!['住德', '世家', '爱屿'].includes(brand)) return it
      return { ...it, brand, brandSource: 'asset-dir' }
    })
    writeFileSync(stagedIndex, JSON.stringify({ items: stageItems }), { encoding: 'utf8', flag: 'wx' })

    result = await new Promise((resolveRun) => {
      let out = ''
      let err = ''
      let child
      try {
        child = spawn(py, [VISUAL_SCRIPT, '--index', stagedIndex, '--out', VISUAL_FILE], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (error) {
        resolveRun({ ok: false, error: '起不来 Python：' + String(error && error.message) })
        return
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch (_e) {}
        resolveRun({ ok: false, error: '判定超时（60s）' })
      }, 60000)
      child.stdout.on('data', (c) => { out += c.toString('utf8') })
      child.stderr.on('data', (c) => { err += c.toString('utf8') })
      child.on('error', (error) => {
        clearTimeout(timer)
        resolveRun({ ok: false, error: 'Python 执行失败：' + String(error && error.message) })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code !== 0) {
          resolveRun({ ok: false, error: '脚本退出码 ' + code, stderr: err.slice(-800) })
          return
        }
        try {
          const line = out.trim().split('\n').pop() || '{}'
          resolveRun(JSON.parse(line))
        } catch (error) {
          resolveRun({ ok: false, error: '解析脚本输出失败', raw: out.slice(-400) })
        }
      })
    })
  } finally {
    try { unlinkSync(stagedIndex) } catch (_e) {}
  }

  if (!result.ok) return result

  // Python's last stdout line is a compact summary; visual.json carries the
  // per-image map needed to apply the final/draft state. Read and validate it.
  let visual
  try { visual = JSON.parse(readFileSync(VISUAL_FILE, 'utf8')) }
  catch (error) { return { ...result, ok: false, error: '判定文件读取失败：' + String((error && error.message) || error) } }
  if (!visual || !visual.items || typeof visual.items !== 'object') {
    return { ...result, ok: false, error: '判定文件格式无效，未更新索引' }
  }
  visual.items = Object.fromEntries(Object.entries(visual.items).map(([p, row]) => {
    const original = source.items.find((it) => keyOf(it.path) === keyOf(p))
    if (!original) return [p, row]
    return [p, {
      ...row,
      brand: original.brand,
      brandSource: original.brandSource || 'none',
      visualBrandCandidate: row.brand,
    }]
  }))
  const applied = applyVisual(visual)
  return { ...result, applied }
}

/** 读 visual.json，把 isFinal 写回索引记录。 */
function applyVisual(visualOverride) {
  if (!visualOverride && !existsSync(VISUAL_FILE)) return 0
  let visual = visualOverride
  if (!visual) {
    try { visual = JSON.parse(readFileSync(VISUAL_FILE, 'utf8')) }
    catch (_error) { return 0 }
  }
  const map = visual && visual.items
  if (!map) return 0
  const { items } = readIndex()
  let changed = 0
  let touched = 0
  for (const it of items) {
    const v = map[it.path]
    if (!v) continue
    // AI 显式登记过的记录（含 isDraft: true）由登记方说了算，
    // 画面判定不许把它翻面 —— 否则 ziliao_archive({isDraft:true}) 形同虚设。
    if (it.source === 'ai') continue
    const nextVisualBrand = ['住德', '世家', '爱屿'].includes(v.brand) ? v.brand : it.brand
    const nextVisualColor = String(v.visualColor || '')
    const nextNamedColor = String(v.namedColor || '')
    const visualEvidence = String(v.brandSource || '')
    if (!it.brandConfirmed && it.brand !== nextVisualBrand && ['filename', 'asset-dir', 'document-text', 'explicit'].includes(visualEvidence)) {
      it.brand = nextVisualBrand
      it.brandSource = visualEvidence
      touched++
    }
    if (it.visualColor !== nextVisualColor) { it.visualColor = nextVisualColor; touched++ }
    if (it.namedColor !== nextNamedColor) { it.namedColor = nextNamedColor; touched++ }
    const nextDraft = v.isFinal !== true
    const nextTopic = v.groupTopic || v.topic || ''
    const nextTime = v.realTime || ''
    const nextFrom = v.timeFrom || ''
    const nextSize = v.topicSize || 1
    if (it.isDraft !== nextDraft) { it.isDraft = nextDraft; changed++ }
    // 这几项也是判定结果，改了就得落盘 —— 只按 isDraft 是否变化来决定写不写，
    // 会把新主题键丢掉：分组明明重算过，索引里还是旧 topic，
    // 面板上「同主题 N 版」和空组统计就全是错的。
    if (it.topic !== nextTopic) { it.topic = nextTopic; touched++ }
    if (it.visualTime !== nextTime) { it.visualTime = nextTime; touched++ }
    if (it.timeFrom !== nextFrom) { it.timeFrom = nextFrom; touched++ }
    if (it.topicSize !== nextSize) { it.topicSize = nextSize; touched++ }
  }
  if (changed || touched) writeIndex(items)
  // 返回「有变化的记录条数」（判面翻转 + 仅元数据更新），供调用方判断是否真写盘
  return changed + touched
}

/* ---------------- 缩略图 ---------------- */

/**
 * 生成（或复用）缩略图。
 *
 * 面板网格要同时显示几十张卡片，直接读原图会卡死：
 * 实测 555 张终版图共 3.7 GB，单张中位数 2.5 MB，最大 360 MB。
 * 缩略图长边 360px、JPEG q82，实测 10 MB → 23 KB，单张 0.25s。
 *
 * 缓存键 = 原图路径 + mtime + 尺寸，原图改了会重新生成。
 * **尺寸必须进键**：否则 360 先生成后，720 详情图会直接复用它，
 * 详情抽屉拿到的还是 360 小图，点开放大就是糊的。
 */
const thumbInflight = new Map()

/**
 * 缩略图请求合并：首屏几十张图几乎同时到达，若每张各 spawn 一个 Python
 * （启动 ~120ms + PIL 导入），浏览器 6 并发排队要十几秒。这里把 40ms 内
 * 到达的未命中请求攒成一批，用一个 --batch 进程生成，再分别 resolve。
 */
const thumbQueue = []
let thumbTimer = null

function flushThumbQueue() {
  thumbTimer = null
  if (!thumbQueue.length) return
  const jobs = thumbQueue.splice(0)
  const py = findPython()
  if (!py || !existsSync(THUMB_SCRIPT)) {
    jobs.forEach((j) => j.resolve(null))
    return
  }
  mkdirSync(THUMB_DIR, { recursive: true })
  const jobsFile = join(THUMB_DIR, `batch-${process.pid}-${randomUUID()}.json`)
  try {
    writeFileSync(jobsFile, JSON.stringify(jobs.map((j) => ({ src: j.src, dst: j.dst, size: j.size }))), 'utf8')
  } catch (_e) {
    jobs.forEach((j) => j.resolve(null))
    return
  }
  let child
  try {
    child = spawn(py, [THUMB_SCRIPT, '--batch', jobsFile], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (_e) {
    try { unlinkSync(jobsFile) } catch (_e2) {}
    jobs.forEach((j) => j.resolve(null))
    return
  }
  let out = ''
  const timer = setTimeout(() => {
    try { child.kill() } catch (_e) {}
    jobs.forEach((j) => j.resolve(null))
    try { unlinkSync(jobsFile) } catch (_e2) {}
  }, 60000)
  child.stdout.on('data', (c) => { out += c.toString('utf8'); if (out.length > 4000000) out = out.slice(-2000000) })
  child.on('error', () => {
    clearTimeout(timer)
    jobs.forEach((j) => j.resolve(null))
    try { unlinkSync(jobsFile) } catch (_e2) {}
  })
  child.on('close', () => {
    clearTimeout(timer)
    try { unlinkSync(jobsFile) } catch (_e2) {}
    let results = []
    try { results = JSON.parse(out.trim().split('\n').pop() || '[]') } catch (_e) {}
    if (!Array.isArray(results)) results = []
    jobs.forEach((j, i) => {
      const r = results[i]
      j.resolve(r && r.ok ? j.dst : null)
    })
  })
}

function queueThumb(src, dst, size) {
  return new Promise((resolveThumb) => {
    thumbQueue.push({ src, dst, size, resolve: resolveThumb })
    if (!thumbTimer) thumbTimer = setTimeout(flushThumbQueue, 40)
  })
}

function thumbCachePath(src, stat, size = 360) {
  let h = 0
  const s = keyOf(src)
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  const stamp = Math.floor(stat.mtimeMs).toString(36)
  return join(THUMB_DIR, (h >>> 0).toString(36) + '-' + stamp + '-' + size + '.jpg')
}

/** 生成缩略图，返回文件路径；失败返回 null。 */
async function makeThumb(src, size = 360) {
  let stat
  try { stat = statSync(src) } catch (_e) { return null }
  if (!stat.isFile()) return null

  const dst = thumbCachePath(src, stat, size)
  if (existsSync(dst)) return dst

  // 同一张图并发请求只跑一次
  const key = keyOf(dst)
  if (thumbInflight.has(key)) return thumbInflight.get(key)

  // 攒批：40ms 内到达的未命中请求合并成一个 --batch 进程
  const job = queueThumb(src, dst, size)

  thumbInflight.set(key, job)
  try {
    return await job
  } finally {
    thumbInflight.delete(key)
  }
}

/**
 * 在系统文件管理器里定位文件。
 *
 * 面板上原本只有「复制路径」，用户还得自己开资源管理器粘贴。这里直接调
 * explorer /select，把文件高亮出来。只对允许根目录下的现存文件生效。
 */
function revealInExplorer(target) {
  const p = String(target || '').replace(/\\/g, '/')
  if (!p) return { ok: false, error: '缺少 path' }
  if (!isAllowed(p)) return { ok: false, error: '路径不在允许范围' }
  if (!existsSync(p)) return { ok: false, error: '文件不存在：' + p }
  try {
    if (process.platform === 'win32') {
      // explorer /select 用反斜杠；退出码非 0 是 explorer 的常态，不据此判失败
      spawn('explorer.exe', ['/select,' + p.replace(/\//g, '\\')], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', ['-R', p], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [dirname(p)], { detached: true, stdio: 'ignore' }).unref()
    }
    return { ok: true, path: p }
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) }
  }
}

/**
 * 清理不再被索引引用的缩略图。
 *
 * 缩略图键 = 路径 + mtime + 尺寸，文件一改或记录一删，旧图就永远留在
 * thumbs/ 里没人管。实测 193 个文件里 110 个已经是这种孤儿。
 *
 * 只删 thumbs 目录下、不在「当前索引算得出的键集合」里的 .jpg，
 * 不碰任何原图。
 */
function gcThumbs() {
  if (!existsSync(THUMB_DIR)) return { ok: true, removed: 0, kept: 0 }
  const { items } = readIndex()
  const keep = new Set()
  for (const it of items) {
    let stat
    try { stat = statSync(it.path) } catch (_e) { continue }
    for (const size of [360, 720]) {
      keep.add(thumbCachePath(it.path, stat, size).split(/[\\/]/).pop())
    }
  }
  let entries
  try { entries = readdirSync(THUMB_DIR) } catch (_e) { return { ok: true, removed: 0, kept: keep.size } }
  let removed = 0
  let bytes = 0
  for (const f of entries) {
    if (!/\.jpg$/i.test(f)) continue
    if (keep.has(f)) continue
    try {
      bytes += statSync(join(THUMB_DIR, f)).size
      unlinkSync(join(THUMB_DIR, f))
      removed++
    } catch (_e) {}
  }
  return { ok: true, removed, kept: keep.size, bytes, freedMB: Number((bytes / 1024 / 1024).toFixed(1)) }
}

/* ---------------- 删除过程稿（移到回收站目录，可恢复） ---------------- */

/**
 * 删除过程稿。
 *
 * 安全策略：不直接 rm，而是**移动到本插件自己的回收区**
 *   H:\DSH\space\资料库\_回收站\<时间戳>\<原相对路径>
 * 这样误删可恢复，也符合「不破坏原工作区」的底线。
 *
 * 只允许删 isDraft === true 的记录；终版一律拒绝。
 */
function trashDrafts(payload) {
  const { items } = readIndex()
  const ids = Array.isArray(payload && payload.ids) ? payload.ids : []
  if (!ids.length) return { ok: false, error: '没有指定要删的记录' }

  const wanted = new Set(ids)
  const targets = items.filter((it) => wanted.has(it.id))
  if (!targets.length) return { ok: false, error: '没找到对应记录' }

  // 硬闸门：只删过程稿
  const finals = targets.filter((it) => it.isDraft !== true)
  if (finals.length) {
    return {
      ok: false,
      error: `拒绝执行：其中 ${finals.length} 条是终版，本操作只删过程稿`,
      blocked: finals.map((it) => ({ title: it.title, path: it.path })),
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const bin = join(ROOT, '_回收站', stamp)

  const moved = []
  const failed = []
  for (const it of targets) {
    const src = it.path

    // 安全闸门：不许移动资料库自己的目录（否则会把回收站搬进回收站）。
    // 目录名不写死：按真实 ROOT 计算，含旧目录，兼容任意安装路径。
    const norm = String(src).replace(/\\/g, '/').toLowerCase()
    const dataRoots = [ROOT, LEGACY_ROOT]
      .filter(Boolean)
      .map((r) => resolve(r).replace(/\\/g, '/').toLowerCase())
    if (dataRoots.some((rootAbs) => norm === rootAbs || norm.startsWith(`${rootAbs}/`))) {
      failed.push({ title: it.title, path: src, error: '路径在资料库数据目录内部，拒绝移动' })
      continue
    }

    if (!existsSync(src)) {
      // 文件已经不在了，只摘索引
      moved.push({ title: it.title, path: src, note: '文件已不存在，仅摘索引' })
      continue
    }
    // 保留原工作区相对路径，便于还原
    let rel = src.replace(/\\/g, '/')
    const space = getSpace()
    const idx = rel.toLowerCase().indexOf(space.toLowerCase())
    rel = idx >= 0 ? rel.slice(idx + space.length + 1) : rel.replace(/^[A-Za-z]:\//, '')
    const dst = join(bin, rel)
    try {
      mkdirSync(dirname(dst), { recursive: true })
      renameSync(src, dst)
      moved.push({ title: it.title, path: src, trash: dst })
    } catch (error) {
      // 跨盘或占用会失败，退化为复制后删除
      try {
        copyFileSync(src, dst)
        unlinkSync(src)
        moved.push({ title: it.title, path: src, trash: dst, note: '已复制后删除' })
      } catch (error2) {
        failed.push({
          title: it.title,
          path: src,
          error: String((error2 && error2.message) || (error && error.message)),
        })
      }
    }
  }

  const movedIds = new Set(
    moved.filter((m) => !failed.some((f) => f.path === m.path)).map((m) => m.path),
  )
  const kept = items.filter((it) => !movedIds.has(it.path))
  if (movedIds.size) writeIndex(kept)

  return {
    ok: true,
    moved: moved.length,
    failed: failed.length,
    trashDir: bin,
    total: kept.length,
    failures: failed.slice(0, 20),
  }
}

/** 列出回收站批次，供面板还原/清空。 */
function listTrash() {
  const binRoot = join(ROOT, '_回收站')
  if (!existsSync(binRoot)) return { ok: true, batches: [] }
  let dirs
  try {
    dirs = readdirSync(binRoot, { withFileTypes: true }).filter((d) => d.isDirectory())
  } catch (_error) {
    return { ok: true, batches: [] }
  }
  const batches = dirs.map((d) => {
    const full = join(binRoot, d.name)
    let count = 0
    let bytes = 0
    const walk = (dir) => {
      let entries
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch (_e) { return }
      for (const e of entries) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else {
          count++
          try { bytes += statSync(p).size } catch (_e) {}
        }
      }
    }
    walk(full)
    return { batch: d.name, count, bytes, path: full }
  }).sort((a, b) => String(b.batch).localeCompare(String(a.batch)))
  return { ok: true, batches }
}

/**
 * 从回收站还原一批文件，并重新登记回索引。
 *
 * 面板上「删除过程稿」写完回收站就断了 —— 用户能看到「已移到回收站，可恢复」，
 * 却没有任何入口把文件搬回来。这里补上反向操作。
 *
 * 参数：{ batch?, items? }  items 形如 [{ trashPath, restoreTo }]
 *   - 只给 batch：还原该批次下全部文件
 *   - 给 items：只还原指定几条
 */
function restoreFromTrash(payload) {
  const binRoot = join(ROOT, '_回收站')
  if (!existsSync(binRoot)) return { ok: false, error: '回收站是空的' }

  let todo = []
  const items = Array.isArray(payload && payload.items) ? payload.items : []
  const batch = String((payload && payload.batch) || '')

  if (items.length) {
    for (const it of items) {
      const src = String((it && it.trashPath) || '').replace(/\\/g, '/')
      const dst = String((it && it.restoreTo) || '').replace(/\\/g, '/')
      if (!src || !dst) continue
      // 只允许还原回收站里的文件，且落点必须在允许根目录内
      if (src.toLowerCase().indexOf(binRoot.toLowerCase().replace(/\\/g, '/')) !== 0) continue
      if (!isAllowed(dst)) continue
      todo.push({ src, dst })
    }
  } else if (batch) {
    const dir = join(binRoot, batch)
    if (!existsSync(dir) || batch.indexOf('..') !== -1) return { ok: false, error: '没有这批回收站记录' }
    const walk = (d) => {
      let entries
      try { entries = readdirSync(d, { withFileTypes: true }) } catch (_e) { return }
      for (const e of entries) {
        const p = join(d, e.name)
        if (e.isDirectory()) { walk(p); continue }
        const rel = p.slice(dir.length + 1)
        todo.push({ src: p.replace(/\\/g, '/'), dst: join(getSpace(), rel).replace(/\\/g, '/') })
      }
    }
    walk(dir)
  }

  if (!todo.length) return { ok: false, error: '没有可还原的文件' }

  const restored = []
  const failed = []
  for (const t of todo) {
    try {
      mkdirSync(dirname(t.dst), { recursive: true })
      // 目标已存在就不覆盖，避免把后来重新生成的新版盖掉
      if (existsSync(t.dst)) { failed.push({ ...t, error: '目标已存在，跳过' }); continue }
      renameSync(t.src, t.dst)
      restored.push(t)
    } catch (error) {
      try {
        copyFileSync(t.src, t.dst)
        unlinkSync(t.src)
        restored.push(t)
      } catch (error2) {
        failed.push({ ...t, error: String((error2 && error2.message) || (error && error.message)) })
      }
    }
  }

  // 还原成功的文件重新登记（同一路径幂等）
  const reindexed = []
  for (const r of restored) {
    try { archive({ path: r.dst, source: 'scan' }); reindexed.push(r.dst) } catch (_e) {}
  }

  return {
    ok: true,
    restored: restored.length,
    reindexed: reindexed.length,
    failed: failed.length,
    failures: failed.slice(0, 20),
    total: readIndex().items.length,
  }
}

function scan(payload) {
  // Read the source gate before touching any existing index records.
  let bindingState
  try { bindingState = workspaceBindings.snapshot() } catch (error) { return { ok: false, error: error.message } }
  // Refuse to build a fresh baseline from a damaged index. Preserve the file
  // and surface the read failure instead of silently overwriting it as empty.
  try { readIndex({ fresh: true }) } catch (error) { return { ok: false, error: '索引读取失败，未开始扫描：' + String((error && error.message) || error) } }
  if (bindingState.configured && !bindingState.boundCount) return { ok: false, error: '还没有绑定工作区或本地文件夹，请先选择资料来源' }
  // 每次扫描先按最新规则补正历史记录，改过推断规则后重跑一次就能生效
  const fixed = rebuild()
  const { items } = readIndex({ fresh: true })
  const seen = new Set(items.map((it) => keyOf(it.path)))
  const added = []
  const skipped = []

  const workspaces = bindingState.workspaces.filter((w) => w.registered && w.available && (!bindingState.configured || w.bound))
  const only = Array.isArray(payload && payload.workspaces) ? payload.workspaces : null

  const sources = [
    ...workspaces.map((w) => ({ ...w, kind: 'workspace' })),
    ...(bindingState.folders || []).filter((f) => f.available).map((f) => ({ ...f, kind: 'folder' })),
  ]
  for (const workspace of sources) {
    const ws = workspace.name
    if (only && !only.includes(ws) && !only.includes(workspace.id)) continue
    // 整类排除的工作区（早报/爱屿早报）不扫
    if (workspace.kind === 'workspace' && EXCLUDED_WORKSPACES.has(ws)) continue
    // 非三大品牌专属工作区不扫（入库范围见 ALLOWED_BRANDS）
    const wsBrand = inferBrand(ws, '')
    if (workspace.kind === 'workspace' && wsBrand !== '其他' && !ALLOWED_BRANDS.has(wsBrand)) continue
    const wsDir = workspace.path
    let scanRoots = []
    if (workspace.kind === 'workspace') {
      let subs
      try { subs = readdirSync(wsDir, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch (_e) { continue }
      scanRoots = subs.filter((d) => OUTPUT_DIR_NAMES.includes(d.name)).map((d) => join(wsDir, d.name))
    } else {
      scanRoots = [wsDir]
    }
    // 工作区根层的散落文稿也收（只看根层文件，不递归）：
    // 成品目录只放图，md / docx 这类文稿常常直接放在工作区根层。
    // 本地文件夹来源是整目录扫描，collectFiles 已经覆盖。
    const files = []
    if (workspace.kind === 'workspace') files.push(...collectRootFiles(wsDir))
    for (const scanRoot of scanRoots) files.push(...collectFiles(scanRoot))
    for (const file of files) {
        const gate = workspaceBindings.access(file)
        if (!gate.ok) { skipped.push(file); continue }
        const key = keyOf(file)
        if (seen.has(key)) { skipped.push(file); continue }
        try {
          // Use path ownership as the authoritative source label; never replace
          // it with a derived content/type label such as "转发语".
          const sourceName = String(gate.workspace && gate.workspace.name || ws)
          const baseInput = {
            path: file,
            workspace: sourceName,
            source: 'scan',
            ...(workspace.kind === 'folder'
              ? { sourceFolderId: workspace.id, type: inferType(sourceName) }
              : { sourceWorkspaceId: String(workspace.id || '') }),
          }
          let docBrand = null
          let color = ''
          if (DOC_EXTS.has(extname(file).toLowerCase())) {
            const doc = readDocText(file, { maxChars: 24000, maxBytes: 1024 * 1024 })
            if (doc && doc.ok) {
              const matches = documentBrandMatches(doc.text)
              const detected = matches.length === 1 ? matches[0] : ''
              color = inferNamedColor(doc.text)
              if (detected) docBrand = { brand: detected, source: 'document-text' }
              else if (color) docBrand = { brand: brandForNamedColor(color), source: 'document-text' }
            }
          }
          const record = makeRecord(baseInput, docBrand || undefined)
          if (color && !record.visualColor) record.visualColor = color
          // 统一走 isExcluded：品牌白名单、整类排除（早报/签约海报）、
          // 逐帧与预览目录都在这一处判定。
          // 以前这里只查 ALLOWED_BRANDS，导致签约海报扫得进来，
          // 只能靠查询层挡 —— 索引里会攒下脏数据。
          if (isExcluded(record.workspace, record.type, record.file, record.brand, record.path)) {
            skipped.push(file)
            continue
          }
          items.push(record)
          seen.add(key)
          added.push(record)
        } catch (_error) { /* 单个文件读不到不影响整轮 */ }
    }
  }

  if (added.length) {
    // Reading documents above yields between records. Merge only scan-created
    // paths into the latest snapshot so an archive/remove from another action
    // during that yield cannot be overwritten by this scan's stale baseline.
    const latest = readIndex({ fresh: true }).items
    const latestKeys = new Set(latest.map((it) => keyOf(it.path)))
    const merged = latest.concat(added.filter((it) => !latestKeys.has(keyOf(it.path))))
    writeIndex(merged)
    return {
      ok: true,
      added: merged.length - latest.length,
      fixed,
      skipped: skipped.length,
      total: merged.length,
      sample: added.slice(0, 10).map((it) => ({ title: it.title, brand: it.brand, type: it.type, date: it.date })),
    }
  }
  return {
    ok: true,
    added: added.length,
    fixed,
    skipped: skipped.length,
    total: items.length,
    sample: added.slice(0, 10).map((it) => ({ title: it.title, brand: it.brand, type: it.type, date: it.date })),
  }
}

/** 扫描 + 画面终稿判定，一步到位。 */
async function scanAndJudge(payload) {
  const result = scan(payload)
  if (!result.ok) return result
  const visual = await runVisual()
  return { ...result, visual }
}

/**
 * 人工确认品牌。
 *
 * 用户在面板上看到图，点一个品牌按钮，就把结果钉死：
 * 写 brand + brandConfirmed=true + brandSource='manual'，
 * 之后无论扫描还是重算都不会再动这条的品牌。
 */
function confirmBrand(payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : []
  const single = payload && payload.id ? [{ id: payload.id, brand: payload.brand, note: payload.note, type: payload.type }] : []
  const list = items.length ? items : single
  if (!list.length) return { ok: false, error: '缺少要确认的记录' }

  const { items: all } = readIndex()
  const byId = new Map(all.map((it) => [it.id, it]))
  let changed = 0
  let typeChanged = 0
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
    if (req.type !== undefined && VISUAL_CATEGORY_VALUES.has(String(req.type))) {
      if (it.type !== String(req.type)) typeChanged++
      it.type = String(req.type)
    }
    it.confirmedAt = new Date().toISOString()
    changed++
  }

  if (changed) writeIndex(all)
  return { ok: true, changed, typeChanged, missing, total: all.length }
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

/* ---------------- 移除：只摘索引 ---------------- */

function remove(ids) {
  const list = Array.isArray(ids) ? ids : [ids].filter(Boolean)
  if (!list.length) return { ok: false, error: '缺少 id' }
  const { items } = readIndex()
  const kept = items.filter((it) => list.indexOf(it.id) === -1)
  writeIndex(kept)
  return { ok: true, removed: items.length - kept.length, total: kept.length }
}

/* ---------------- 查询 ---------------- */

function query(params) {
  const { items, updatedAt } = readIndex()
  const brand = params.get('brand') || ''
  const derived = queryDerived(items)
  const candidates = brand ? (derived.byBrand.get(brand) || []) : derived.pool
  const type = params.get('type') || ''
  const from = params.get('from') || ''
  const to = params.get('to') || ''
  const q = (params.get('q') || '').toLowerCase()
  // 默认只看终版；drafts=1 才把过程稿也带出来
  const withDrafts = params.get('drafts') === '1'
  // review=1 只给品牌证据弱的（需要人工确认）
  const onlyReview = params.get('review') === '1'

  let list = candidates.filter((it) => {
    // 只收图片与文档：旧索引里残留的 psd/ai 等工程文件不显示
    if (!INDEX_EXTS.has(String(it.ext || '').toLowerCase())) return false
    // 整类排除（早报等流水线产物）
    if (isExcluded(it.workspace, it.type, it.file, it.brand, it.path)) return false
    if (!withDrafts && it.isDraft === true) return false
    if (onlyReview && !needsBrandReview(it)) return false
    if (brand && it.brand !== brand) return false
    if (type && it.type !== type) return false
    if (from && String(it.date) < from) return false
    if (to && String(it.date) > to) return false
    if (q) {
      // 搜索结果也要覆盖品牌与类型，否则输「签约海报」这种词搜不到任何东西
      const hay = [it.title, it.file, it.note, it.workspace, it.brand, it.type,
        ...(it.tags || [])].join(' ').toLowerCase()
      if (hay.indexOf(q) === -1) return false
    }
    return true
  })
  list = list.slice().sort((a, b) => {
    const d = String(b.date).localeCompare(String(a.date))
    return d !== 0 ? d : String(b.addedAt).localeCompare(String(a.addedAt))
  })

  // 改稿史：同一主题（同工作区 + 同品牌 + 同主题键）下的其他版本。
  // 过程稿不在面板单独展示，但作为「这张改过几版」的证据挂到终版条目上。
  const versionsOf = (it) => {
    if (!it.topic) return []
    const key = `${it.sourceFolderId || it.sourceWorkspaceId || it.workspace || ''}|${it.brand || '其他'}|${it.topic}`
    const group = derived.byTopic.get(key) || []
    return group
      .filter((other) => other.id !== it.id)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map((other) => ({
        path: other.path,
        file: other.file,
        title: other.title,
        date: other.date,
        isDraft: other.isDraft === true,
      }))
  }

  // 返工记录：按成品路径关联到卡片上，让「为什么返工」和成片在一起。
  const reworkByPath = new Map()
  for (const scope of knowledge.scopes()) {
    for (const card of knowledge.listReworkCards(scope)) {
      if (!card.productPath) continue
      const key = card.productPath.replace(/\\/g, '/')
      const list2 = reworkByPath.get(key) || []
      list2.push({ phenomenon: card.phenomenon, cause: card.cause, date: card.date, scope })
      reworkByPath.set(key, list2)
    }
  }
  const withContext = list.map((it) => ({
    ...it,
    versions: versionsOf(it),
    sourceFolderId: it.sourceFolderId || '',
    sourceWorkspaceId: it.sourceWorkspaceId || '',
    rework: reworkByPath.get(String(it.path || '').replace(/\\/g, '/')) || [],
  }))

  // 统计口径：图片与文档都算（早报等整类排除的工作区不计入）
  const { pool, finals, reviewCount } = derived

  return {
    ok: true,
    count: list.length,
    total: pool.length,
    finals: finals.length,
    drafts: pool.length - finals.length,
    review: reviewCount,
    updatedAt,
    items: withContext,
    // 统计口径跟随当前视图：看终版时只统计终版
    // Brand chips remain switchable: do not collapse the facet to the chosen brand.
    brands: countField(withDrafts ? derived.pool : derived.finals, 'brand', '', type, from, to, q, onlyReview),
    types: countField(withDrafts ? derived.pool : derived.finals, 'type', brand, type, from, to, q, onlyReview),
  }
}

function countField(source, field, brand, type, from, to, q, onlyReview) {
  const counts = {}
  for (const it of source) {
    if (brand && it.brand !== brand) continue
    if (type && it.type !== type) continue
    if (from && String(it.date) < from) continue
    if (to && String(it.date) > to) continue
    if (onlyReview && !needsBrandReview(it)) continue
    if (q) {
      const hay = [it.title, it.file, it.note, it.workspace, it.brand, it.type, ...(it.tags || [])].join(' ').toLowerCase()
      if (!hay.includes(q)) continue
    }
    const key = it[field] || '其他'
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

/**
 * 当前会话的工作区目录。
 * 优先宿主工作区服务，其次会话 header 的原始目录，最后才退回进程目录。
 * 不写死任何盘符：目录来自宿主会话与工作区注册表。
 */
function sessionCwd(ctx, exec) {
  const agent = exec && exec.agent
  const session = agent && (agent.session || (ctx.agents && typeof ctx.agents.get === 'function'
    ? ctx.agents.get(agent.id) && ctx.agents.get(agent.id).session
    : undefined))
  let cwd = ''
  try {
    const wd = ctx && typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
    if (wd && session && typeof wd.get === 'function') cwd = wd.get(session)
  } catch {}
  if (!cwd && session && session.header && session.header.cwd) cwd = session.header.cwd
  if (!cwd) cwd = process.cwd()
  return cwd
}

/* ---------------- 原图直出 ---------------- */
function isAllowed(target) {
  try {
    const binding = workspaceBindings.access(target)
    if (binding.configured) return binding.ok === true
  } catch { return false }
  const full = resolve(target).replace(/\\/g, '/')
  return getAllowedRoots().some((root) => {
    const r = resolve(root).replace(/\\/g, '/')
    return full === r || full.startsWith(r + '/')
  })
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
}

function send(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.length),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function apply(ctx) {
  ctx.inject(['connection'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/index-clear', methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
        try {
          if (request.method === 'GET') {
            const { count, revision } = clearIndexSnapshot()
            return reply({ ok: true, count, revision })
          }
          let payload
          try { payload = await request.json() } catch { return reply({ ok: false, error: '请求 JSON 无效' }, 400) }
          const result = clearIndex(payload)
          return reply(result, result.ok ? 200 : result.conflict ? 409 : 400)
        } catch (error) { return reply({ ok: false, error: String(error.message || error) }, 500) }
      },
    }), 'dsh-ziliaoku: authenticated index clear')
  })
  ctx.inject(['connection', 'workspaceRegistry'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/folders',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const payload = await request.json()
          const result = workspaceBindings.saveFolders(payload)
          return Response.json(result, { status: result.ok ? 200 : result.conflict ? 409 : 400, headers: { 'cache-control': 'no-store' } })
        } catch (error) { return Response.json({ ok: false, error: error.message }, { status: 500 }) }
      },
    }), 'dsh-ziliaoku: authenticated local folders')
  })
  ctx.inject(['connection', 'workspaceRegistry'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/workspaces',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          if (request.method === 'GET') {
            return Response.json(workspaceBindings.snapshot(), { status: 200, headers: { 'cache-control': 'no-store' } })
          }
          let payload
          try { payload = await request.json() } catch {
            return Response.json({ ok: false, error: '请求 JSON 无效' }, { status: 400 })
          }
          const result = workspaceBindings.save(payload)
          return Response.json(result, { status: result.ok ? 200 : result.conflict ? 409 : 400, headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          return Response.json({ ok: false, error: String((error && error.message) || error) }, { status: 500 })
        }
      },
    }), 'dsh-ziliaoku: authenticated workspace bindings')
  })
  ctx.inject(['connection', 'workspaceRegistry'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/knowledge',
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          if (request.method === 'GET') {
            return Response.json({ ok: true, config: knowledge.config() }, { status: 200, headers: { 'cache-control': 'no-store' } })
          }
          let payload
          try { payload = await request.json() } catch {
            return Response.json({ ok: false, error: '请求 JSON 无效' }, { status: 400 })
          }
          const action = String(payload.action || 'config')
          if (action === 'config') {
            const result = knowledge.saveConfig(payload.config || payload)
            return Response.json(result, { status: 200, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'rework') {
            const result = knowledge.writeReworkCard({ ...(payload.input || payload), cwd: process.cwd() })
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'promote') {
            const result = knowledge.promoteRules({ ...(payload.input || payload), cwd: process.cwd() })
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'summarize') {
            const result = knowledge.summarizeRework({ ...(payload.input || payload), cwd: process.cwd() })
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'visual_candidates') {
            const result = await classifyVisualBrand({ ...(payload.input || payload), signal: request.signal })
            if (result.ok) {
              try { storeVisualBrandCandidates(result.candidates) }
              catch (error) { return Response.json({ ok: false, error: String((error && error.message) || error), candidates: result.candidates }, { status: 500, headers: { 'cache-control': 'no-store' } }) }
            }
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'visual_confirm') {
            const result = confirmVisualBrand(payload.input || payload)
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'visual_pending') {
            const candidates = readVisualBrandCandidates()
            return Response.json({ ok: true, count: candidates.length, candidates }, { status: 200, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'prepare') {
            const result = knowledge.prepareWorkspaces(selectedWorkspacesForDirs())
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          return Response.json({ ok: false, error: `未知操作：${action}` }, { status: 400 })
        } catch (error) {
          return Response.json({ ok: false, error: String((error && error.message) || error) }, { status: 500 })
        }
      },
    }), 'dsh-ziliaoku: authenticated knowledge settings')
  })
  ctx.inject(['connection', 'workspaceRegistry'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/visual-brand',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const body = await request.json()
          const action = String(body && body.action || '')
          if (action === 'classify') {
            const result = await classifyVisualBrand({ ...(body.input || {}), signal: request.signal })
            if (result.ok) {
              try { storeVisualBrandCandidates(result.candidates) }
              catch (error) { return Response.json({ ok: false, error: String((error && error.message) || error), candidates: result.candidates }, { status: 500, headers: { 'cache-control': 'no-store' } }) }
            }
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'pending') {
            const candidates = readVisualBrandCandidates()
            return Response.json({ ok: true, count: candidates.length, candidates }, { status: 200, headers: { 'cache-control': 'no-store' } })
          }
          if (action === 'confirm') {
            const result = confirmVisualBrand(body.input || {})
            return Response.json(result, { status: result.ok ? 200 : 400, headers: { 'cache-control': 'no-store' } })
          }
          return Response.json({ ok: false, error: '未知视觉候选操作' }, { status: 400 })
        } catch (error) {
          return Response.json({ ok: false, error: String((error && error.message) || error) }, { status: 500 })
        }
      },
    }), 'dsh-ziliaoku: authenticated visual brand candidates')
  })
  ctx.inject(['connection', 'workspaceRegistry'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: '/api/dsh-ziliaoku/visual-setup',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
        try {
          if (request.method !== 'POST') return reply({ ok: false, error: '只支持 POST' }, 405)
          const body = await request.json()
          const action = String(body && body.action || 'setup')
          if (action === 'setup') {
            const preference = readVisualEnginePref()
            // 只有用户明确选了 Agent 引擎才探测模型能力：resolveModelInfo 会连模型服务，
            // 免费模式（auto/ocr/rule）根本不用 Agent，每次打开面板都探测会白等十几秒。
            let agent = { ok: false, reason: '当前未使用 Agent 引擎，无需探测' }
            if (shouldProbeAgent(preference)) {
              agent = agentVisionProbe ? await agentVisionProbe() : { ok: false, reason: '当前宿主未提供图片模型能力' }
            }
            const agentReady = !!(agent.ok && agent.supportsImage && visualBrandClassifier)
            const ocrReady = ocrRuntimeReady()
            const ruleReady = !!findPython() && existsSync(resolve(HERE, '..', 'scripts', 'brand-color.py'))
            let recommended, ready, hint
            if (preference === 'agent') {
              recommended = 'agent'; ready = agentReady
              hint = agentReady ? '已选择 Agent 图片模型（云端）：每次识别可能消耗额度，只在明确确认后发送。' : '已选择 Agent 图片模型，但当前默认模型不支持图片输入：' + (agent.reason || '请切换回自动/OCR/颜色规则，避免失败')
            } else if (preference === 'ocr') {
              recommended = 'ocr'; ready = ocrReady
              hint = ocrReady ? '已选择 PP-OCRv4 文字识别：读取海报文字匹配品牌/类别；无文字时退回颜色弱线索。' : '已选择 OCR 文字识别但运行时未安装：可点「一键安装 OCR 运行时」'
            } else if (preference === 'rule') {
              recommended = 'rule'; ready = ruleReady
              hint = ruleReady ? '已选择颜色规则（弱线索：蓝→住德、橙→世家、紫/粉→爱屿），不调用云端模型。' : '颜色规则不可用：缺少 Python/Pillow 或规则脚本'
            } else {
              // 自动模式只在本机免费引擎中选，绝不自动走 Agent 云端计费。
              recommended = ocrReady ? 'ocr' : ruleReady ? 'rule' : 'download'
              ready = recommended !== 'download'
              hint = ocrReady ? '自动（免费优先）：使用 PP-OCRv4 读取海报文字匹配品牌/类别；无文字时退回颜色弱线索。不调用云端模型。'
                : ruleReady ? '自动（免费优先）：使用颜色规则给弱候选（蓝→住德、橙→世家、紫/粉→爱屿），不调用云端模型；人物肤色等可能误判。'
                  : '尚未找到可用识图能力：请一键安装 OCR 运行时，或检查 Python/Pillow 是否可用。'
            }
            return reply({
              ok: true,
              agent: { ready: agentReady, provider: agent.provider || '', model: agent.model || '', reason: agent.reason },
              ocr: {
                ready: ocrReady,
                bundled: ocrRuntimeIsBundled(),
                reason: ocrReady
                  ? (ocrRuntimeIsBundled() ? 'PP-OCRv4 文字识别可用（插件内置运行时）' : 'PP-OCRv4 文字识别可用（插件数据目录运行时）')
                  : '未找到 OCR 运行时（内置组件缺失，且未安装到插件数据目录）',
              },
              rule: { ready: ruleReady, reason: ruleReady ? '颜色规则可用（弱线索，需人工确认）' : '缺少 Python/Pillow 或规则脚本' },
              preference,
              ready,
              recommended,
              hint,
            })
          }
          if (action === 'visual_engine') {
            return reply(saveVisualEnginePref(String(body.engine || body.visualEngine || 'auto')))
          }
          if (action === 'ocr_install') {
            const result = await installOcrRuntime()
            return reply(result, result.ok ? 200 : 400)
          }
          return reply({ ok: false, error: '未知操作：' + action }, 400)
        } catch (error) {
          return reply({ ok: false, error: String((error && error.message) || error) }, 500)
        }
      },
    }), 'dsh-ziliaoku: authenticated visual setup')
  })
  ctx.inject(['workspaceRegistry'], (scope) => {
    const provider = () => scope.workspaceRegistry.list().map((w) => ({ id: String(w.id), name: w.title, path: w.path }))
    registeredWorkspaces = provider
    scope.effect(() => () => { if (registeredWorkspaces === provider) registeredWorkspaces = null }, '资料库工作区来源')
  })
  // Optional, explicit visual classification. It is only available inside an
  // Agent composition with an image-capable model; ordinary scans stay offline.
  ctx.inject(['llm', 'attachments', 'agentDefaultModel'], (scope) => {
    const llm = scope.get('llm')
    const defaults = scope.get('agentDefaultModel')
    if (!llm || !defaults || typeof llm.stream !== 'function' || typeof defaults.currentSelection !== 'function') return
    agentVisionProbe = async () => {
      try {
        const selection = defaults.currentSelection()
        const provider = String(selection && selection.provider || '')
        const model = String(selection && selection.model || '')
        if (!provider || !model) return { ok: false, reason: '当前默认模型未配置' }
        const info = await llm.resolveModelInfo(provider, model)
        const supportsImage = Array.isArray(info.inputModalities) && info.inputModalities.includes('image')
        return { ok: true, provider, model, supportsImage, reason: supportsImage ? '当前模型支持图片输入' : '当前模型不支持图片输入' }
      } catch (error) {
        return { ok: false, reason: String((error && error.message) || error) }
      }
    }
    visualBrandClassifier = async (item, { signal } = {}) => {
      if (signal && signal.aborted) throw signal.reason || new Error('识别已取消')
      const selection = defaults.currentSelection()
      const provider = String(selection && selection.provider || '')
      const model = String(selection && selection.model || '')
      if (!provider || !model) throw new Error('当前默认模型未配置')
      const info = await llm.resolveModelInfo(provider, model, signal)
      if (!Array.isArray(info.inputModalities) || !info.inputModalities.includes('image')) {
        throw new Error('当前默认模型不支持图片输入，请切换到图像模型后再显式重试')
      }
      const bytes = readFileSync(item.path)
      if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error('图片为空或超过单张 8 MiB 限制')
      const mediaType = MIME[extname(item.path).toLowerCase()]
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mediaType)) throw new Error('不支持的图片格式')
      const attachment = await scope.get('attachments').saveImage({ data: bytes, mediaType, name: item.file })
      const prompt = [
        '你是资料库图片的品牌/主色候选标注器。仅看图中明确的品牌证据，不因环境或文件名猜。',
        'brand 只能是住德、世家、爱屿、其他、未知；color 只能是蓝色、橙色、红色、绿色、白色、黑色、黄色、紫色、其他、未知。',
        'confidence 是 0 到 1；reason 不超过 80 字。证据不足输出未知。只返回单个 JSON 对象，不要 Markdown。',
        `来源工作区：${item.workspace || '未知'}；当前索引品牌：${item.brand || '其他'}；当前品牌证据：${item.brandSource || 'none'}。`,
      ].join('\n')
      let text = ''
      for await (const chunk of llm.stream({
        provider,
        model,
        signal,
        messages: [{ role: 'user', content: [ { type: 'text', text: prompt }, { type: 'image', attachment } ] }],
        maxTokens: 192,
      })) {
        if (signal && signal.aborted) throw signal.reason || new Error('识别已取消')
        if (chunk.type === 'text-delta') text += String(chunk.text || '')
        if (chunk.type === 'finish' && chunk.reason && chunk.reason.kind !== 'stop') {
          throw new Error(chunk.reason.kind === 'error' ? (chunk.reason.failure.message || '视觉模型失败') : '视觉模型未正常完成')
        }
      }
      const parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
      return { ...parsed, provider, model }
    }
    scope.effect(() => () => { visualBrandClassifier = null; agentVisionProbe = null }, '资料库视觉候选分类器')
  })
  /* ---- AI 工具：定稿时主动登记 ---- */
  try {
    ctx.inject(['tools'], (scope) => {
      const tools = scope.get('tools')
      if (tools === undefined || typeof tools.register !== 'function') return
      const asText = (value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

      tools.register({
        name: 'ziliao_archive',
        description:
          '把一个已定稿的产物登记进本机「资料库」索引，供资料库面板按时间/品牌/类型检索与预览。图片与文稿（md / txt / docx / xlsx / pptx）都能登记。只登记路径，不移动、不复制、不删除原文件。**只登记终版**——过程稿、试稿、版本稿不要登记；万不得已要登记过程稿，必须传 isDraft: true。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '产物的绝对路径（必填）' },
            title: { type: 'string', description: '展示标题；省略则用文件名' },
            brand: { type: 'string', enum: ['住德', '世家', '爱屿', '其他'], description: '品牌；省略则按工作区名推断' },
            type: { type: 'string', description: '产物类型，如 加盟海报/早报/月报/五虎榜单/GIF动图；省略则按工作区名推断' },
            date: { type: 'string', description: '内容日期 YYYY-MM-DD；省略则从文件名推断，再退到修改时间' },
            workspace: { type: 'string', description: '所属工作区名，如 住德加盟海报' },
            tags: { type: 'array', items: { type: 'string' }, description: '自定义标签' },
            note: { type: 'string', description: '一句话备注，如门店名、期号' },
            isDraft: { type: 'boolean', description: '是否过程稿；终版不要传或传 false。过程稿默认在面板里隐藏。' },
          },
          required: ['path'],
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}) {
          return archive(args)
        },
      })

      tools.register({
        name: 'ziliao_scan',
        description:
          '扫描各工作区成品目录补录进「资料库」，并按画面判定终稿：同一主题同一品牌只留最后一张画面，其余标为过程稿（面板默认隐藏）。时间取文件名内嵌的真实出图时间（mtime 常被拷贝污染）。幂等，可反复跑。',
        parameters: {
          type: 'object',
          properties: {
            workspaces: { type: 'array', items: { type: 'string' }, description: '只扫这些工作区；省略则扫全部' },
          },
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}) {
          return scanAndJudge(args)
        },
      })

      tools.register({
        name: 'ziliao_visual_candidates',
        description: '仅在用户明确要求时，为指定的最多 8 张已选来源图片生成品牌/类别/主色候选。默认 auto 只走本机免费引擎（OCR→颜色规则），不会调用云端；显式传 engine:"agent" 才用 Agent 图片模型并可能消耗额度。只返回候选，不修改品牌、终稿状态或索引；需人工确认后才会写入。',
        parameters: {
          type: 'object',
          properties: {
            ids: { type: 'array', items: { type: 'string' }, description: '要识别的索引条目 id（必填，避免批量误调用）' },
            limit: { type: 'integer', minimum: 1, maximum: 8, description: '最多 8 张，默认 4' },
            engine: { type: 'string', enum: ['agent', 'ocr', 'rule', 'auto'], description: '可选；省略按设置页保存的引擎偏好，默认 auto 免费优先，不含 Agent' },
          },
          required: ['ids'],
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}, exec = {}) {
          const result = await classifyVisualBrand({ ...args, signal: exec.signal })
          if (result.ok) storeVisualBrandCandidates(result.candidates)
          return result
        },
      })

      tools.register({
        name: 'ziliao_read',
        description:
          '读取一份文档的正文并返回纯文本：支持 md / txt / docx / xlsx / pptx；老格式 doc / xls / ppt 会自动找本机的 Office、WPS 或 LibreOffice 转成新格式再读（本机都没有就报错，让你另存为新格式）。只读不改，不移动、不删除原文件。用来读文稿、规则、清单与表格内容。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '文档绝对路径（必填）' },
            maxChars: { type: 'integer', description: '最多返回多少字符，默认 20000' },
          },
          required: ['path'],
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}) {
          const target = String((args && args.path) || '').trim()
          if (target === '') return { ok: false, error: '缺少 path' }
          if (!isAllowed(target)) return { ok: false, error: '路径不在允许范围：' + target }
          return await readText(target, { maxChars: Number(args && args.maxChars) || 20000 })
        },
      })

      /* ---- 返工记录与规则库：与资料库同一份真源 ---- */

      tools.register({
        name: 'ziliao_rework_card',
        description:
          '把一次返工写成返工卡片，落到用户配置的 Obsidian 仓库里。**现象与真实原因必须由用户给出**，不要替他猜；讨论别人的作品、或只是情绪不满时不写。关联成品路径可填，填了就能在资料库面板那张成品卡片上看到这次返工。',
        parameters: {
          type: 'object',
          properties: {
            phenomenon: { type: 'string', description: '现象：看到什么，哪一行、哪一块、哪张图（必填）' },
            cause: { type: 'string', description: '真实原因，不写"没注意"（必填）' },
            project: { type: 'string', description: '项目名，如 早报 / 住德加盟海报' },
            brand: { type: 'string', description: '品牌：住德 / 世家 / 爱屿 / 其他' },
            stage: { type: 'string', description: '环节：文案 / 出图 / 剪辑 / 交付 等' },
            productPath: { type: 'string', description: '关联成品的绝对路径；填了会关联到资料库卡片' },
          },
          required: ['phenomenon', 'cause'],
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}, exec = {}) {
          return knowledge.writeReworkCard({ ...args, cwd: sessionCwd(scope, exec) })
        },
      })

      tools.register({
        name: 'ziliao_summarize_rework',
        description:
          '汇总当前工作区的返工卡片，按真实原因分组，把达到条数阈值的同类列为候选规则，并写入候选规则清单。**候选不等于规则**，需用户确认后才能升级。',
        parameters: {
          type: 'object',
          properties: {
            threshold: { type: 'integer', description: '同类多少条列为候选；省略用设置里的阈值' },
          },
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}, exec = {}) {
          return knowledge.summarizeRework({ ...args, cwd: sessionCwd(scope, exec) })
        },
      })

      tools.register({
        name: 'ziliao_promote_rule',
        description:
          '把用户已经确认过的规则条目升级为正式规则，写进 Obsidian 仓库的模板库；之后每次制作前会自动注入给 AI。**只写用户明确确认过的条目**，不要自行升级候选。',
        parameters: {
          type: 'object',
          properties: {
            rules: { type: 'array', items: { type: 'string' }, description: '已确认的规则条目（必填）' },
          },
          required: ['rules'],
        },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute(args = {}, exec = {}) {
          return knowledge.promoteRules({ ...args, cwd: sessionCwd(scope, exec) })
        },
      })

      tools.register({
        name: 'ziliao_prepare_workspaces',
        description:
          '为「资料来源」里勾选的工作区，在 Obsidian 仓库里建好返工卡片、候选规则与正式规则目录，并回报建了哪些、哪些失败。可重复调用。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: { schema: { type: 'object' }, render: (_a, v) => asText(v) },
        async execute() {
          return knowledge.prepareWorkspaces(selectedWorkspacesForDirs())
        },
      })
    })
  } catch (_error) { /* 工具缺席不该拖垮面板 */ }

  /* ---- 正式规则注入：每次制作前，AI 自动看到人工确认过的规则 ---- */
  try {
    ctx.inject(['systemPrompt'], (scope) => {
      const sp = scope.get('systemPrompt')
      if (!sp || typeof sp.section !== 'function') return
      const dispose = sp.section({
        name: 'ziliaoku-rules',
        order: 60,
        text: (context) => {
          try {
            const session = context && context.session
            const scopeName = knowledge.scopeName(sessionCwd(scope, { agent: { session } }))
            const rules = knowledge.readRules(scopeName)
            if (!rules.global.length && !rules.scope.length) return ''
            const lines = ['## 资料库正式规则（人工确认，必须遵守）']
            for (const rule of rules.global) lines.push(`- ${rule}`)
            for (const rule of rules.scope) lines.push(`- ${rule}`)
            return lines.join('\n')
          } catch (_error) { return '' }
        },
      })
      scope.effect(() => () => { if (typeof dispose === 'function') dispose() })
    })
  } catch (_error) { /* 提示注入缺席不该拖垮面板 */ }

  /* ---- HTTP：面板读写 + 原图直出 ---- */
  ctx.inject(['webServer'], (scope) => {
    scope.effect(
      () =>
        scope.webServer.register({
          kind: 'prefix',
          path: '/dsh-ziliaoku',
          handler: async (req, res) => {
            let url
            try {
              url = new URL(req.url ?? '/', 'http://x')
            } catch (_error) {
              send(res, 400, { error: 'bad url' })
              return
            }
            const pathname = url.pathname

            // Binding writes remove index entries, so require the host's owner admission.
            if (pathname === '/dsh-ziliaoku/workspaces') {
              send(res, 404, { ok: false, error: '工作区管理请使用已认证的 /api 路由' })
              return
            }

            if (pathname === '/dsh-ziliaoku/thumb') {
              if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { allow: 'GET, HEAD' })
                res.end()
                return
              }
              const target = url.searchParams.get('path') || ''
              if (target === '') { send(res, 400, { error: '缺少 path' }); return }
              if (!isAllowed(target)) { send(res, 403, { error: '路径不在允许范围' }); return }
              if (!existsSync(target)) { send(res, 404, { error: '文件不存在' }); return }
              const size = Math.min(1600, Math.max(120, Number(url.searchParams.get('size')) || 360))
              const thumb = await makeThumb(target, size)
              if (!thumb) { send(res, 500, { error: '缩略图生成失败' }); return }
              let st
              try { st = statSync(thumb) } catch (_e) { send(res, 500, { error: '缩略图读取失败' }); return }
              res.writeHead(200, {
                'content-type': 'image/jpeg',
                'content-length': String(st.size),
                'cache-control': 'private, max-age=3600',
              })
              if (req.method === 'HEAD') { res.end(); return }
              const stream = createReadStream(thumb)
              stream.on('error', () => { try { res.destroy() } catch (_e) {} })
              stream.pipe(res)
              return
            }

            if (pathname === '/dsh-ziliaoku/file') {
              if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { allow: 'GET, HEAD' })
                res.end()
                return
              }
              const target = url.searchParams.get('path') || ''
              if (target === '') { send(res, 400, { error: '缺少 path' }); return }
              if (!isAllowed(target)) { send(res, 403, { error: '路径不在允许范围' }); return }
              if (!existsSync(target)) { send(res, 404, { error: '文件不存在' }); return }
              let stat
              try { stat = statSync(target) } catch (_error) { send(res, 404, { error: '读不到文件' }); return }
              if (!stat.isFile()) { send(res, 400, { error: '不是文件' }); return }
              const ext = extname(target).toLowerCase()
              const mime = MIME[ext]
              if (!mime) { send(res, 415, { error: '不是可预览的图片：' + ext }); return }
              res.writeHead(200, {
                'content-type': mime,
                'content-length': String(stat.size),
                'cache-control': 'private, max-age=300',
              })
              if (req.method === 'HEAD') { res.end(); return }
              const stream = createReadStream(target)
              stream.on('error', () => { try { res.destroy() } catch (_e) {} })
              stream.pipe(res)
              return
            }

            // 在资源管理器里定位文件：面板上「复制路径」之外，更需要直接定位
            if (pathname === '/dsh-ziliaoku/reveal') {
              if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return }
              let bodyR = {}
              try {
                const rawR = await readBody(req)
                bodyR = rawR === '' ? {} : JSON.parse(rawR)
              } catch (error) {
                send(res, 400, { error: String(error && error.message ? error.message : error) })
                return
              }
              send(res, 200, revealInExplorer(bodyR && bodyR.path))
              return
            }

            // 文档正文：md / txt / docx / xlsx / pptx 读成纯文本，给面板预览
            if (pathname === '/dsh-ziliaoku/text') {
              if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { allow: 'GET, HEAD' })
                res.end()
                return
              }
              const target = url.searchParams.get('path') || ''
              if (target === '') { send(res, 400, { error: '缺少 path' }); return }
              if (!isAllowed(target)) { send(res, 403, { error: '路径不在允许范围' }); return }
              const maxChars = Math.min(200000, Math.max(1000, Number(url.searchParams.get('maxChars')) || 20000))
              send(res, 200, await readText(target, { maxChars }))
              return
            }

            if (pathname === '/dsh-ziliaoku/index') {
              if (req.method !== 'GET' && req.method !== 'HEAD') {
                res.writeHead(405, { allow: 'GET, HEAD' })
                res.end()
                return
              }
              const state = safeReadIndex()
              if (!state.ok) { send(res, 503, { ok: false, error: state.error, code: 'INDEX_READ_FAILED' }); return }
              try { send(res, 200, query(url.searchParams)) }
              catch (error) { send(res, 503, { ok: false, error: String((error && error.message) || error), code: 'INDEX_READ_FAILED' }) }
              return
            }

            // 以下都是写操作：先确认路径合法（未知路径一律 404），再确认方法
            if (pathname === '/dsh-ziliaoku/trash') {
              if (req.method === 'GET') { send(res, 200, listTrash()); return }
              send(res, 405, { error: '用 POST /purge 执行删除' })
              return
            }

            // 回收站还原：POST /restore { batch } 或 { items: [{trashPath, restoreTo}] }
            if (pathname === '/dsh-ziliaoku/restore') {
              if (req.method !== 'POST') {
                res.writeHead(405, { allow: 'POST' })
                res.end()
                return
              }
              let body2 = {}
              try {
                const raw2 = await readBody(req)
                body2 = raw2 === '' ? {} : JSON.parse(raw2)
              } catch (error) {
                send(res, 400, { error: String(error && error.message ? error.message : error) })
                return
              }
              send(res, 200, restoreFromTrash(body2))
              return
            }

            // 待确认品牌队列
            if (pathname === '/dsh-ziliaoku/review') {
              if (req.method === 'GET') { send(res, 200, brandReviewQueue()); return }
              send(res, 405, { error: '用 POST /confirm 提交确认结果' })
              return
            }

            // 知识库只读面：配置、正式规则、某张成品的返工记录
            if (pathname === '/dsh-ziliaoku/knowledge') {
              if (req.method !== 'GET') {
                res.writeHead(405, { allow: 'GET' })
                res.end()
                return
              }
              const target = url.searchParams.get('path') || ''
              const scopeName = knowledge.scopeName(process.cwd())
              const rules = knowledge.readRules(scopeName)
              send(res, 200, {
                ok: true,
                config: knowledge.config(),
                rules,
                rework: target ? knowledge.findReworkByProduct(target) : [],
              })
              return
            }

            const WRITE_ROUTES = ['/dsh-ziliaoku/archive', '/dsh-ziliaoku/scan', '/dsh-ziliaoku/visual', '/dsh-ziliaoku/remove', '/dsh-ziliaoku/purge', '/dsh-ziliaoku/gc', '/dsh-ziliaoku/confirm']
            if (WRITE_ROUTES.indexOf(pathname) === -1) {
              send(res, 404, { error: 'not found' })
              return
            }
            if (req.method !== 'POST') {
              res.writeHead(405, { allow: 'POST' })
              res.end()
              return
            }

            let body = {}
            try {
              const raw = await readBody(req)
              body = raw === '' ? {} : JSON.parse(raw)
            } catch (error) {
              send(res, 400, { error: String(error && error.message ? error.message : error) })
              return
            }

            if (pathname === '/dsh-ziliaoku/archive') { send(res, 200, archive(body)); return }
            if (pathname === '/dsh-ziliaoku/scan') { send(res, 200, await scanAndJudge(body)); return }
            if (pathname === '/dsh-ziliaoku/visual') { send(res, 200, await runVisual()); return }
            if (pathname === '/dsh-ziliaoku/purge') { send(res, 200, trashDrafts(body)); return }
            if (pathname === '/dsh-ziliaoku/gc') { send(res, 200, gcThumbs()); return }
            if (pathname === '/dsh-ziliaoku/confirm') { send(res, 200, confirmBrand(body)); return }
            send(res, 200, remove(body.ids || body.id))
          },
        }),
      'dsh-ziliaoku: routes',
    )
  })
}

export {
  archive, scan, scanAndJudge, runVisual, query, remove,
  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb, revealInExplorer,
  confirmBrand, brandReviewQueue, inferBrandWithSource, inferDocumentBrand, inferNamedColor, needsBrandReview,
  classifyVisualBrand, confirmVisualBrand, readVisualBrandCandidates, storeVisualBrandCandidates,
  chooseVisualEngine,
  shouldProbeAgent,
}
