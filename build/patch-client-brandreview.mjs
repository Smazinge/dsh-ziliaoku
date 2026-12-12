/**
 * 前端：待确认品牌面板。
 *
 * 用法：node build/patch-client-brandreview.mjs [--dry]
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

/* ===== 1. 状态：只看待确认 ===== */
patch('lib/client.js', [{
  id: 'review-state',
  old: `      const [trashOpen, setTrashOpen] = useState(false)`,
  new: `      // 只显示品牌证据弱的记录，逐张人工定品牌
      const [onlyReview, setOnlyReview] = useState(false)
      const [trashOpen, setTrashOpen] = useState(false)`,
}])

/* ===== 2. 请求带上 review=1 ===== */
patch('lib/client.js', [{
  id: 'review-param',
  old: `          if (showDrafts) sp.set('drafts', '1')`,
  new: `          if (showDrafts) sp.set('drafts', '1')
          if (onlyReview) sp.set('review', '1')`,
}])

patch('lib/client.js', [{
  id: 'review-dep',
  old: `      }, [brand, type, q, range, fromOf, showDrafts])`,
  new: `      }, [brand, type, q, range, fromOf, showDrafts, onlyReview])`,
}])

patch('lib/client.js', [{
  id: 'review-page-reset',
  old: `      useEffect(() => { setShown(PAGE_SIZE) }, [brand, type, q, range, showDrafts])`,
  new: `      useEffect(() => { setShown(PAGE_SIZE) }, [brand, type, q, range, showDrafts, onlyReview])`,
}])

/* ===== 3. 确认品牌回调 ===== */
patch('lib/client.js', [{
  id: 'confirm-brand-cb',
  old: `      /** 读回收站批次。 */`,
  new: `      /** 给一条记录钉死品牌（人工确认后台不再被自动判定改动）。 */
      const confirmBrand = useCallback(async (id, nextBrand) => {
        setBusy('confirm')
        try {
          const res = await fetch('/dsh-ziliao/confirm', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ items: [{ id, brand: nextBrand }] }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '确认失败')
          showToast('已确认：' + nextBrand)
          await load()
        } catch (err) {
          showToast('确认失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, showToast])

      /** 读回收站批次。 */`,
}])

/* ===== 4. 头部按钮 ===== */
patch('lib/client.js', [{
  id: 'review-btn',
  old: `            h('button', {
              className: 'zl-btn',
              onClick: () => { setTrashOpen(true); loadTrash() },
              title: '看回收站里删过的过程稿，可还原',
            }, '回收站'),`,
  new: `            (data.review || 0) > 0 || onlyReview
              ? h('button', {
                  className: 'zl-btn' + (onlyReview ? ' pri' : ''),
                  onClick: () => setOnlyReview(!onlyReview),
                  title: '品牌只从路径推出来、没在文件名里写明的图，逐张确认',
                  style: onlyReview ? null : { borderColor: 'var(--zl-warn)', color: 'var(--zl-warn)' },
                }, onlyReview ? '退出确认' : '待确认品牌 ' + (data.review || 0))
              : null,
            h('button', {
              className: 'zl-btn',
              onClick: () => { setTrashOpen(true); loadTrash() },
              title: '看回收站里删过的过程稿，可还原',
            }, '回收站'),`,
}])

/* ===== 5. 卡片上标出「待确认」 ===== */
patch('lib/client.js', [{
  id: 'card-review-badge',
  old: `                          it.isDraft ? h('span', { className: 'badge draft', style: { left: 'auto', right: 6 } }, '过程稿') : null`,
  new: `                          it.isDraft
                            ? h('span', { className: 'badge draft', style: { left: 'auto', right: 6 } }, '过程稿')
                            : (it.brandConfirmed !== true && (it.brandSource === 'path' || it.brandSource === 'workspace' || !it.brandSource)
                                ? h('span', { className: 'badge draft', style: { left: 'auto', right: 6, background: 'rgba(180,83,9,.86)' } }, '待确认')
                                : null)`,
}])

/* ===== 6. 详情抽屉里加品牌确认区 ===== */
patch('lib/client.js', [{
  id: 'drawer-brand-confirm',
  old: `                h('dl', { className: 'zl-kv' },
                  h('dt', null, '日期'), h('dd', null, fmtDate(sel.date)),`,
  new: `                sel.brandConfirmed !== true && (sel.brandSource === 'path' || sel.brandSource === 'workspace' || !sel.brandSource)
                  ? h('div', {
                      style: {
                        border: '1px solid var(--zl-warn)', borderRadius: 8,
                        padding: '10px 12px', marginBottom: 14,
                        background: 'rgba(247,144,9,.06)',
                      },
                    },
                      h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4, color: 'var(--zl-warn)' } },
                        '这张图的品牌是推出来的，请确认'),
                      h('div', { className: 'zl-sub', style: { marginBottom: 8 } },
                        sel.brandSource === 'path'
                          ? '依据：所在目录名含品牌词，文件名本身没写。'
                          : '依据：只靠工作区名推断。'),
                      h('div', { className: 'zl-frow' },
                        ['爱屿', '世家', '住德', '其他'].map((b) =>
                          h('button', {
                            key: b,
                            className: 'zl-chip' + (sel.brand === b ? ' on' : ''),
                            disabled: busy === 'confirm',
                            onClick: () => confirmBrand(sel.id, b),
                          }, b))
                      )
                    )
                  : null,
                h('dl', { className: 'zl-kv' },
                  h('dt', null, '日期'), h('dd', null, fmtDate(sel.date)),`,
}])

/* 已确认的显示确认标记 */
patch('lib/client.js', [{
  id: 'drawer-brand-confirmed',
  old: `                  h('dt', null, '品牌'), h('dd', null, sel.brand || '其他'),`,
  new: `                  h('dt', null, '品牌'),
                  h('dd', null,
                    sel.brand || '其他',
                    sel.brandConfirmed === true
                      ? h('span', { className: 'zl-tag', style: { marginLeft: 6 } }, '已确认')
                      : (sel.brandSource === 'filename' || sel.brandSource === 'asset-dir'
                          ? h('span', { className: 'zl-tag', style: { marginLeft: 6 } }, '文件名写明')
                          : null)),`,
}])

/* ===== 7. 空态文案 ===== */
patch('lib/client.js', [{
  id: 'review-empty-text',
  old: `                ? h('div', { className: 'zl-empty' },
                    h('b', null, total === 0 ? '资料库还是空的' : '没有符合条件的产物'),`,
  new: `                ? h('div', { className: 'zl-empty' },
                    h('b', null, onlyReview ? '没有待确认的了' : (total === 0 ? '资料库还是空的' : '没有符合条件的产物')),`,
}])

patch('lib/client.js', [{
  id: 'review-empty-hint',
  old: `                    total === 0
                      ? '点右上角「扫描补录」把各工作区成品目录里的历史文件收进来，'
                      : '换个筛选条件试试，或者点「重置」看全部。',`,
  new: `                    onlyReview
                      ? '所有图片的品牌都有文件名或目录作依据了。'
                      : (total === 0
                          ? '点右上角「扫描补录」把各工作区成品目录里的历史文件收进来，'
                          : '换个筛选条件试试，或者点「重置」看全部。'),`,
}])

/* ================= 落盘 ================= */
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
