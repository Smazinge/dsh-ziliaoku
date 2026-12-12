/**
 * 2026-12-11 前端补丁（client.js）。
 *
 * 用法：node build/patch-client-2026-12-11.mjs [--dry]
 *
 * 前缀式替换：old 必须恰好命中一次，写入后回读确认。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const dry = process.argv.includes('--dry')

/**
 * 按文件累积改动：同一文件的多条 edits 必须叠在同一份文本上，
 * 否则每条都从磁盘原文算起、逐条写盘，后写的会把前面的覆盖掉。
 */
const byFile = new Map()
function patch(file, edits) {
  const cur = byFile.get(file)
  const path = resolve(ROOT, file)
  if (!cur) {
    const raw = readFileSync(path)
    if (raw[0] === 0xef) throw new Error(file + ' 带 BOM')
    const text = raw.toString('utf8')
    byFile.set(file, { path, before: text, after: text, ids: [] })
  }
  const st = byFile.get(file)
  for (const e of edits) {
    const hits = st.after.split(e.old).length - 1
    if (hits !== 1) throw new Error(`${file} [${e.id}] 命中 ${hits} 次（要求 1 次）`)
    st.after = st.after.replace(e.old, e.new)
    st.ids.push(e.id)
  }
}

const results = []

/* ============ A. 搜索防抖 ============ */
patch('lib/client.js', [{
  id: 'debounced-search',
  old: `      const [q, setQ] = useState('')`,
  new: `      const [q, setQ] = useState('')
      // 输入框的即时值 vs 真正去打接口的值：每次按键都打全量 /index，
      // 几百条时输入会一顿一顿的。250ms 内没有新按键才发请求。
      const [qLive, setQLive] = useState('')`,
}])

patch('lib/client.js', [{
  id: 'debounce-effect',
  old: `      useEffect(() => { load() }, [load])`,
  new: `      useEffect(() => { load() }, [load])

      // 防抖：qLive 停下来 250ms 才同步给 q，q 变了才触发 load
      useEffect(() => {
        if (qLive === q) return undefined
        const timer = window.setTimeout(() => setQ(qLive), 250)
        return () => window.clearTimeout(timer)
      }, [qLive, q])`,
}])

patch('lib/client.js', [{
  id: 'input-binds-qLive',
  old: `                h('input', {
                  value: q,
                  placeholder: '搜标题、文件名、备注…',
                  onChange: (e) => setQ(e.target.value),
                }),
                q ? h('button', { className: 'clr', onClick: () => setQ(''), title: '清空' }, '×') : null`,
  new: `                h('input', {
                  value: qLive,
                  placeholder: '搜标题、文件名、品牌、类型、备注…',
                  onChange: (e) => setQLive(e.target.value),
                }),
                qLive ? h('button', {
                  className: 'clr',
                  onClick: () => { setQLive(''); setQ('') },
                  title: '清空',
                }, '×') : null`,
}])

patch('lib/client.js', [{
  id: 'reset-clears-live',
  old: `              onClick: () => { setQ(''); setBrand(''); setType(''); setRange('all') },`,
  new: `              onClick: () => { setQLive(''); setQ(''); setBrand(''); setType(''); setRange('all') },`,
}])

/* ============ B. 类型筛选不再静默截断 ============ */
patch('lib/client.js', [{
  id: 'types-show-all',
  old: `      const types = useMemo(() => {
        const m = data.types || {}
        return Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 14)
      }, [data.types])`,
  new: `      // 以前这里 slice(0, 14)：第 15 种类型直接看不见，也没有「更多」。
      // 类型本来就不多（目前 6 种），全列出来更实在。
      const [showAllTypes, setShowAllTypes] = useState(false)
      const types = useMemo(() => {
        const m = data.types || {}
        return Object.keys(m).sort((a, b) => m[b] - m[a])
      }, [data.types])
      const TYPE_COLLAPSE = 12
      const shownTypes = showAllTypes ? types : types.slice(0, TYPE_COLLAPSE)`,
}])

patch('lib/client.js', [{
  id: 'types-render-shown',
  old: `                  types.map((tp) =>
                    h('button', {
                      key: tp,
                      className: 'zl-chip' + (type === tp ? ' on' : ''),
                      onClick: () => setType(type === tp ? '' : tp),
                    }, tp, h('span', { className: 'n' }, data.types[tp])))
                )`,
  new: `                  shownTypes.map((tp) =>
                    h('button', {
                      key: tp,
                      className: 'zl-chip' + (type === tp ? ' on' : ''),
                      onClick: () => setType(type === tp ? '' : tp),
                    }, tp, h('span', { className: 'n' }, data.types[tp]))),
                  types.length > TYPE_COLLAPSE
                    ? h('button', {
                        className: 'zl-chip',
                        onClick: () => setShowAllTypes(!showAllTypes),
                      }, showAllTypes ? '收起' : ('还有 ' + (types.length - TYPE_COLLAPSE) + ' 种'))
                    : null
                )`,
}])

/* ============ C. 打开资源管理器 ============ */
patch('lib/index.mjs', [{
  id: 'host-reveal-route',
  old: `            if (pathname === '/dsh-ziliao/index') {`,
  new: `            // 在资源管理器里定位文件：面板上「复制路径」之外，更需要直接定位
            if (pathname === '/dsh-ziliao/reveal') {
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

            if (pathname === '/dsh-ziliao/index') {`,
}])

patch('lib/index.mjs', [{
  id: 'host-reveal-fn',
  old: `/**
 * 清理不再被索引引用的缩略图。`,
  new: `/**
 * 在系统文件管理器里定位文件。
 *
 * 面板上原本只有「复制路径」，用户还得自己开资源管理器粘贴。这里直接调
 * explorer /select，把文件高亮出来。只对允许根目录下的现存文件生效。
 */
function revealInExplorer(target) {
  const p = String(target || '').replace(/\\\\/g, '/')
  if (!p) return { ok: false, error: '缺少 path' }
  if (!isAllowed(p)) return { ok: false, error: '路径不在允许范围' }
  if (!existsSync(p)) return { ok: false, error: '文件不存在：' + p }
  try {
    if (process.platform === 'win32') {
      // explorer /select 用反斜杠；退出码非 0 是 explorer 的常态，不据此判失败
      spawn('explorer.exe', ['/select,' + p.replace(/\\//g, '\\\\')], {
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
 * 清理不再被索引引用的缩略图。`,
}])

patch('lib/index.mjs', [{
  id: 'export-reveal',
  old: `  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb,`,
  new: `  trashDrafts, listTrash, restoreFromTrash, gcThumbs, makeThumb, revealInExplorer,`,
}])

/* ============ D. 回收站面板 ============ */
patch('lib/client.js', [{
  id: 'trash-state',
  old: `      const [full, setFull] = useState(false)`,
  new: `      const [full, setFull] = useState(false)
      // 回收站：以前只有「删除过程稿」写进去，没有任何读回的入口，
      // README 说「可恢复」但面板上找不到路。
      const [trashOpen, setTrashOpen] = useState(false)
      const [trash, setTrash] = useState({ batches: [] })`,
}])

patch('lib/client.js', [{
  id: 'trash-load-cb',
  old: `      const openPath = useCallback(async (p) => {
        try {
          await navigator.clipboard.writeText(p)
          showToast('路径已复制到剪贴板')
        } catch (_e) {
          showToast(p)
        }
      }, [showToast])`,
  new: `      const openPath = useCallback(async (p) => {
        try {
          await navigator.clipboard.writeText(p)
          showToast('路径已复制到剪贴板')
        } catch (_e) {
          showToast(p)
        }
      }, [showToast])

      /** 在资源管理器里定位（宿主 explorer /select）。 */
      const revealPath = useCallback(async (p) => {
        try {
          const res = await fetch('/dsh-ziliao/reveal', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: p }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '定位失败')
          showToast('已在资源管理器中定位')
        } catch (err) {
          showToast('定位失败：' + String((err && err.message) || err))
        }
      }, [showToast])

      /** 读回收站批次。 */
      const loadTrash = useCallback(async () => {
        try {
          const res = await fetch('/dsh-ziliao/trash', { cache: 'no-store' })
          const json = await res.json()
          setTrash(json && Array.isArray(json.batches) ? json : { batches: [] })
        } catch (err) {
          showToast('读回收站失败：' + String((err && err.message) || err))
        }
      }, [showToast])

      /** 还原一个批次，还原成功的文件会重新登记回索引。 */
      const restoreBatch = useCallback(async (batch) => {
        setBusy('restore')
        try {
          const res = await fetch('/dsh-ziliao/restore', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ batch }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '还原失败')
          showToast('已还原 ' + json.restored + ' 个文件，重新登记 ' + json.reindexed + ' 条'
            + (json.failed ? '，' + json.failed + ' 个跳过' : ''))
          await loadTrash()
          await load()
        } catch (err) {
          showToast('还原失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, loadTrash, showToast])

      /** 清理没人引用的缩略图。 */
      const gcThumbs = useCallback(async () => {
        setBusy('gc')
        try {
          const res = await fetch('/dsh-ziliao/gc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '清理失败')
          showToast('清掉 ' + json.removed + ' 个无主缩略图，释放 ' + (json.freedMB || 0) + ' MB')
        } catch (err) {
          showToast('清理失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [showToast])`,
}])

/* 头部按钮：回收站 + 清缩略图 */
patch('lib/client.js', [{
  id: 'head-trash-btn',
  old: `            h('button', {
              className: 'zl-btn',
              onClick: () => { setQLive(''); setQ(''); setBrand(''); setType(''); setRange('all') },
              title: '清空所有筛选',
            }, '重置'),`,
  new: `            h('button', {
              className: 'zl-btn',
              onClick: () => { setQLive(''); setQ(''); setBrand(''); setType(''); setRange('all') },
              title: '清空所有筛选',
            }, '重置'),
            h('button', {
              className: 'zl-btn',
              onClick: () => { setTrashOpen(true); loadTrash() },
              title: '看回收站里删过的过程稿，可还原',
            }, '回收站'),
            h('button', {
              className: 'zl-btn',
              disabled: busy === 'gc',
              onClick: gcThumbs,
              title: '清理已不在索引里的缩略图缓存',
            }, busy === 'gc' ? '清理中…' : '清缩略图'),`,
}])

/* 详情抽屉加「定位」按钮 */
patch('lib/client.js', [{
  id: 'drawer-reveal-btn',
  old: `                h('button', { className: 'zl-btn pri', onClick: () => openPath(sel.path) }, '复制路径'),`,
  new: `                h('button', { className: 'zl-btn pri', onClick: () => revealPath(sel.path) }, '打开位置'),
                h('button', { className: 'zl-btn', onClick: () => openPath(sel.path) }, '复制路径'),`,
}])

/* 回收站抽屉渲染 */
patch('lib/client.js', [{
  id: 'trash-drawer-render',
  old: `        toast ? h('div', { className: 'zl-toast' }, toast) : null`,
  new: `        /* ---------- 回收站 ---------- */
        trashOpen
          ? h(React.Fragment, null,
              h('div', {
                className: 'zl-mask',
                onClick: () => setTrashOpen(false),
              }),
              h('div', { className: 'zl-drawer', onClick: (e) => e.stopPropagation() },
                h('div', { className: 'zl-dh' },
                  h('span', { className: 't' }, '回收站'),
                  h('button', {
                    className: 'zl-btn zl-collapse',
                    onClick: () => setTrashOpen(false),
                    title: '收起（Esc）',
                  }, '收起 ›')
                ),
                h('div', { className: 'zl-db' },
                  (trash.batches || []).length === 0
                    ? h('div', { className: 'zl-empty' },
                        h('b', null, '回收站是空的'),
                        '删掉的草稿会进这里，随时可以还原。')
                    : h('div', null,
                        h('div', { className: 'zl-kv', style: { marginBottom: 10 } },
                          h('dt', null, '说明'),
                          h('dd', null, '文件在 资料库\\_回收站 下，还原会搬回原工作区并重新登记。')
                        ),
                        (trash.batches || []).map((b) =>
                          h('div', {
                            key: b.batch,
                            style: {
                              border: '1px solid var(--zl-border)',
                              borderRadius: 8,
                              padding: '10px 12px',
                              marginBottom: 8,
                            },
                          },
                            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } },
                              String(b.batch).replace('T', ' ').slice(0, 19)),
                            h('div', { className: 'zl-sub', style: { marginBottom: 8 } },
                              h('span', null, b.count + ' 个文件'),
                              h('span', { className: 'zl-tag' }, fmtSize(b.bytes) || '—')
                            ),
                            h('button', {
                              className: 'zl-btn',
                              disabled: busy === 'restore',
                              onClick: () => restoreBatch(b.batch),
                            }, busy === 'restore' ? '还原中…' : '还原这一批')
                          )
                        )
                      )
                )
              )
            )
          : null,

        toast ? h('div', { className: 'zl-toast' }, toast) : null`,
}])

/* Esc 也能关回收站 */
patch('lib/client.js', [{
  id: 'esc-closes-trash',
  old: `      useEffect(() => {
        if (!sel && !full) return
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          if (full) setFull(false)
          else setSel(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [sel, full])`,
  new: `      useEffect(() => {
        if (!sel && !full && !trashOpen) return
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          if (full) setFull(false)
          else if (trashOpen) setTrashOpen(false)
          else setSel(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [sel, full, trashOpen])`,
}])

/* 删完过程稿顺手刷新回收站计数 */
const OLD_PURGE_TOAST = '          showToast(`已移到回收站 ${json.moved} 条${json.failed ? `，${json.failed} 条失败` : \'\'}`)\n          await load()'
const NEW_PURGE_TOAST = '          showToast(`已移到回收站 ${json.moved} 条${json.failed ? `，${json.failed} 条失败` : \'\'}（右上角「回收站」可还原）`)\n          await load()\n          if (trashOpen) await loadTrash()'
patch('lib/client.js', [{
  id: 'purge-refresh-trash',
  old: OLD_PURGE_TOAST,
  new: NEW_PURGE_TOAST,
}])

/* ================= 落盘：每个文件只写一次 ================= */
let total = 0
for (const [file, r] of byFile) {
  if (r.before === r.after) { console.log('  - 无变化：', file); continue }
  if (dry) {
    console.log('  [dry]', r.path.replace(ROOT, '.'), '→', r.ids.length, '处')
    console.log('        ', r.ids.join(', '))
    total += r.ids.length
    continue
  }
  writeFileSync(r.path, r.after, 'utf8')
  if (readFileSync(r.path, 'utf8') !== r.after) throw new Error('回读不一致：' + r.path)
  total += r.ids.length
  console.log('  ✅', r.path.replace(ROOT, '.'), '→', r.ids.length, '处')
  console.log('        ', r.ids.join(', '))
}
console.log(dry ? '\n[dry] 共 ' + total + ' 处待执行，未写盘。' : '\n共应用 ' + total + ' 处改动，回读一致。')
