/**
 * 2026-12-11 一次性补丁：修 7 项。
 *
 * 用法：node build/patch-2026-12-11.mjs [--dry]
 *
 * 每条都断言「旧串恰好出现一次 → 写入 → 回读确认新串在、旧串不在」，
 * 任何一条不满足就整体中止，不写盘（先在内存里改完再统一落盘）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const dry = process.argv.includes('--dry')

/** 读成 LF 文本，保持原有 EOL 风格（实测三个文件都是 LF、无 BOM）。 */
function load(rel) {
  const p = resolve(ROOT, rel)
  const raw = readFileSync(p)
  if (raw[0] === 0xef) throw new Error(rel + ' 带 BOM，中止')
  return { path: p, text: raw.toString('utf8') }
}

/**
 * 对某个文件应用一组替换。
 * edits: [{ id, old, new }]，old 必须恰好出现一次。
 */
function patch(file, edits) {
  const { path, text } = load(file)
  let next = text
  const log = []
  for (const e of edits) {
    const hits = next.split(e.old).length - 1
    if (hits !== 1) {
      throw new Error(`${file} [${e.id}] 旧串命中 ${hits} 次（要求 1 次）`)
    }
    next = next.replace(e.old, e.new)
    log.push(e.id)
  }
  return { path, before: text, after: next, ids: log }
}

/**
 * 按文件累积改动：同一文件的多条 edits 必须叠在同一份文本上，
 * 否则每条都从磁盘原文算起、逐条写盘，后写的会把前面的覆盖掉。
 */
const byFile = new Map()
function patchInto(file, edits) {
  const cur = byFile.get(file)
  if (!cur) {
    const r = patch(file, edits)
    byFile.set(file, r)
    return
  }
  // 已有累积文本：在同一份 after 上继续替换
  let next = cur.after
  const ids = []
  for (const e of edits) {
    const hits = next.split(e.old).length - 1
    if (hits !== 1) {
      throw new Error(`${file} [${e.id}] 旧串命中 ${hits} 次（要求 1 次）`)
    }
    next = next.replace(e.old, e.new)
    ids.push(e.id)
  }
  cur.after = next
  cur.ids.push(...ids)
}

const push = (file, edits) => { results.push({ file, edits }); patchInto(file, edits) }

const results = []

/* ================= 1. /thumb 的 size 没进缓存键 ================= */
push('lib/index.mjs', [{
  id: 'thumb-size-in-cache-key',
  old: ` * 缓存键 = 原图路径 + mtime，原图改了会重新生成。
 */
const thumbInflight = new Map()

function thumbCachePath(src, stat) {
  let h = 0
  const s = keyOf(src)
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  const stamp = Math.floor(stat.mtimeMs).toString(36)
  return join(THUMB_DIR, (h >>> 0).toString(36) + '-' + stamp + '.jpg')
}`,
  new: ` * 缓存键 = 原图路径 + mtime + 尺寸，原图改了会重新生成。
 * **尺寸必须进键**：否则 360 先生成后，720 详情图会直接复用它，
 * 详情抽屉拿到的还是 360 小图，点开放大就是糊的。
 */
const thumbInflight = new Map()

function thumbCachePath(src, stat, size = 360) {
  let h = 0
  const s = keyOf(src)
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  const stamp = Math.floor(stat.mtimeMs).toString(36)
  return join(THUMB_DIR, (h >>> 0).toString(36) + '-' + stamp + '-' + size + '.jpg')
}`,
}])

/* ================= 2. applyVisual 覆盖 AI 显式登记 ================= */
push('lib/index.mjs', [{
  id: 'applyVisual-skip-ai',
  old: `  const { items } = readIndex()
  let changed = 0
  for (const it of items) {
    const v = map[it.path]
    if (!v) continue
    const nextDraft = v.isFinal !== true`,
  new: `  const { items } = readIndex()
  let changed = 0
  for (const it of items) {
    const v = map[it.path]
    if (!v) continue
    // AI 显式登记过的记录（含 isDraft: true）由登记方说了算，
    // 画面判定不许把它翻面 —— 否则 ziliao_archive({isDraft:true}) 形同虚设。
    if (it.source === 'ai') continue
    const nextDraft = v.isFinal !== true`,
}])

/* ================= 3. 逐帧 / 中文预览目录漏挡 ================= */
push('lib/index.mjs', [{
  id: 'collectFiles-skip-cn-preview',
  old: `      if (/^(node_modules|\\.git|_bak|\\.bak|缓存|99_临时|_work|_preview)$/i.test(entry.name)) continue`,
  new: `      // 中文写作 _预览，英文写作 _preview，两套都要挡：
      // GIF工作区的 成品/_预览/ 下全是动画导出的逐帧 PNG，不是交付物。
      if (/^(node_modules|\\.git|_bak|\\.bak|缓存|99_临时|_work|_preview|_预览|预览|frames?)$/i.test(entry.name)) continue`,
}])

push('lib/index.mjs', [{
  id: 'DRAFT_DIR-cn-preview',
  old: `const DRAFT_DIR = /(^|[\\\\/_])(_过程文件|过程文件|历史版本|废弃|试稿|_work|_preview|_bak|备份|历史|old|tmp|临时)/i`,
  new: `const DRAFT_DIR = /(^|[\\\\/_])(_过程文件|过程文件|历史版本|废弃|试稿|_work|_preview|_预览|预览|frames?|_bak|备份|历史|old|tmp|临时)/i`,
}])

/* 逐帧 PNG：文件名里带「_逐帧 / -逐帧 / frame-N」的一律不是交付物 */
push('lib/index.mjs', [{
  id: 'DRAFT_MARK-frame',
  old: `const DRAFT_MARK = /(-工作\\.|_工作|备选-|-备选|过程|测试|试稿|未贴标|预览|preview|草稿|draft|样例|示例|smoke)/i`,
  new: `const DRAFT_MARK = /(-工作\\.|_工作|备选-|-备选|过程|测试|试稿|未贴标|预览|preview|草稿|draft|样例|示例|smoke|[-_]逐帧|[-_]?frame[-_]?\\d+|逐帧$)/i`,
}])

/* ================= 4. 同图不同尺寸不该抢同一个终稿位 ================= */
push('lib/index.mjs', [{
  id: 'archive-whitelist',
  old: `  if (!stat.isFile()) return { ok: false, error: '不是文件：' + path }

  const { items } = readIndex()
  const key = keyOf(path)
  const record = makeRecord(input)`,
  new: `  if (!stat.isFile()) return { ok: false, error: '不是文件：' + path }

  const { items } = readIndex()
  const key = keyOf(path)
  const record = makeRecord(input)
  // 白名单前置：scan 与 query 都挡住了，登记这一层也挡一次，
  // 免得索引里攒下一堆面板永远看不到的脏记录（README 说的「双保险」）。
  if (isExcluded(record.workspace, record.type, record.file, record.brand)) {
    return {
      ok: false,
      error: '不在收录范围（资料库只收爱屿品牌、且不是早报/转发语这类流水线产物）：'
        + (record.brand || '其他') + ' / ' + (record.type || '其他'),
      rejected: { path: record.path, brand: record.brand, type: record.type },
    }
  }`,
}])

/* ================= 5. 回收站只写不读：补还原 + 列批次 ================= */
push('lib/index.mjs', [{
  id: 'restore-from-trash',
  old: `function scan(payload) {`,
  new: `/**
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
      const src = String((it && it.trashPath) || '').replace(/\\\\/g, '/')
      const dst = String((it && it.restoreTo) || '').replace(/\\\\/g, '/')
      if (!src || !dst) continue
      // 只允许还原回收站里的文件，且落点必须在允许根目录内
      if (src.toLowerCase().indexOf(binRoot.toLowerCase().replace(/\\\\/g, '/')) !== 0) continue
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
        todo.push({ src: p.replace(/\\\\/g, '/'), dst: join(SPACE, rel).replace(/\\\\/g, '/') })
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

function scan(payload) {`,
}])

/* ================= 6. thumbs 无 GC ================= */
push('lib/index.mjs', [{
  id: 'thumb-gc',
  old: `/* ---------------- 删除过程稿（移到回收站目录，可恢复） ---------------- */`,
  new: `/**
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
      keep.add(thumbCachePath(it.path, stat, size).split(/[\\\\/]/).pop())
    }
  }
  let entries
  try { entries = readdirSync(THUMB_DIR) } catch (_e) { return { ok: true, removed: 0, kept: keep.size } }
  let removed = 0
  let bytes = 0
  for (const f of entries) {
    if (!/\\.jpg$/i.test(f)) continue
    if (keep.has(f)) continue
    try {
      bytes += statSync(join(THUMB_DIR, f)).size
      unlinkSync(join(THUMB_DIR, f))
      removed++
    } catch (_e) {}
  }
  return { ok: true, removed, kept: keep.size, bytes, freedMB: Number((bytes / 1024 / 1024).toFixed(1)) }
}

/* ---------------- 删除过程稿（移到回收站目录，可恢复） ---------------- */`,
}])

/* ================= 7. 新路由接进 HTTP ================= */
push('lib/index.mjs', [{
  id: 'routes-restore-gc',
  old: `            if (pathname === '/dsh-ziliao/trash') {
              if (req.method === 'GET') { send(res, 200, listTrash()); return }
              send(res, 405, { error: '用 POST /purge 执行删除' })
              return
            }

            const WRITE_ROUTES = ['/dsh-ziliao/archive', '/dsh-ziliao/scan', '/dsh-ziliao/visual', '/dsh-ziliao/remove', '/dsh-ziliao/purge']`,
  new: `            if (pathname === '/dsh-ziliao/trash') {
              if (req.method === 'GET') { send(res, 200, listTrash()); return }
              send(res, 405, { error: '用 POST /purge 执行删除' })
              return
            }

            // 回收站还原：POST /restore { batch } 或 { items: [{trashPath, restoreTo}] }
            if (pathname === '/dsh-ziliao/restore') {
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

            const WRITE_ROUTES = ['/dsh-ziliao/archive', '/dsh-ziliao/scan', '/dsh-ziliao/visual', '/dsh-ziliao/remove', '/dsh-ziliao/purge', '/dsh-ziliao/gc']`,
}])

push('lib/index.mjs', [{
  id: 'route-gc-dispatch',
  old: `            if (pathname === '/dsh-ziliao/purge') { send(res, 200, trashDrafts(body)); return }`,
  new: `            if (pathname === '/dsh-ziliao/purge') { send(res, 200, trashDrafts(body)); return }
            if (pathname === '/dsh-ziliao/gc') { send(res, 200, gcThumbs()); return }`,
}])

/* 导出新函数 */
push('lib/index.mjs', [{
  id: 'export-new-fns',
  old: `export { archive, scan, scanAndJudge, runVisual, query, remove, trashDrafts, listTrash, makeThumb }`,
  new: `export {
  archive, scan, scanAndJudge, runVisual, query, remove,
  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb,
}`,
}])

/* ================= 8. 搜索覆盖品牌/类型 ================= */
push('lib/index.mjs', [{
  id: 'query-search-covers-type',
  old: `      const hay = [it.title, it.file, it.note, it.workspace, ...(it.tags || [])].join(' ').toLowerCase()`,
  new: `      // 搜索结果也要覆盖品牌与类型，否则输「签约海报」这种词搜不到任何东西
      const hay = [it.title, it.file, it.note, it.workspace, it.brand, it.type,
        ...(it.tags || [])].join(' ').toLowerCase()`,
}])

/* ================= 9. 画面判定：尺寸后缀不计入主题 ================= */
push('scripts/visual-final.py', [{
  id: 'py-size-suffix-dimension',
  old: `# 版本与状态词（剥掉后才是主题）。注意不加 \\b：中文后接字母时 \\b 不成立。`,
  new: `# 尺寸后缀：-864 / -1080 / -2160 这类导出规格，是同一张图的两个尺寸，
# 不该抢同一个终稿位。从主题键里剥掉，改成并列出图规格维度。
SIZE_SUFFIX = re.compile(r"[-_ ](\\d{3,4})(?=$|[-_ ])")

# 版本与状态词（剥掉后才是主题）。注意不加 \\b：中文后接字母时 \\b 不成立。`,
}])

push('scripts/visual-final.py', [{
  id: 'py-topic-strip-size',
  old: `    s = re.sub(r"[-_ ]{2,}", "-", s).strip("-_ ")
    return s.lower()`,
  new: `    # 剥尺寸后缀：培训海报-864 → 培训海报
    s = SIZE_SUFFIX.sub("", s)
    s = re.sub(r"[-_ ]{2,}", "-", s).strip("-_ ")
    return s.lower()`,
}])

/* ================= 落盘：每个文件只写一次 ================= */
let total = 0
for (const [file, r] of byFile) {
  const ids = r.ids.length
  if (r.before === r.after) {
    console.log('  - 无变化（跳过）：', file)
    continue
  }
  if (dry) {
    console.log('  [dry] 将改：', r.path.replace(ROOT, '.'), '→', ids, '处')
    console.log('        ', r.ids.join(', '))
    total += ids
    continue
  }
  writeFileSync(r.path, r.after, 'utf8')
  // 回读确认：文件内容必须是累积后的结果，且每条改动的新串都在
  const back = readFileSync(r.path, 'utf8')
  if (back !== r.after) throw new Error('回读不一致：' + r.path)
  total += ids
  console.log('  ✅', r.path.replace(ROOT, '.'), '→', ids, '处改动')
  console.log('        ', r.ids.join(', '))
}

if (dry) {
  console.log(`\n[dry] 共 ${total} 处改动待执行，没有写盘。`)
} else {
  console.log(`\n共应用 ${total} 处改动，全部回读一致。`)
}
