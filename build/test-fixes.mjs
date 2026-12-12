/**
 * 2026-12-11 七项修复的专项回归。
 *
 * 用法：ELECTRON_RUN_AS_NODE=1 "H:/DSH/程序/DeepSeek Harness.exe" build/test-fixes.mjs
 *
 * 只测这次改的东西，不重复 selftest 的通用项。
 * 会备份真实 index.json / visual.json，跑完原样恢复。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const INDEX = 'H:/DSH/space/资料库/index.json'
const VISUAL = 'H:/DSH/space/资料库/visual.json'
const ROOT = 'H:/DSH/space/资料库'
const PY = 'C:/Users/43790/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe'

let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)) }
}

// 备份
const idxBak = existsSync(INDEX) ? readFileSync(INDEX, 'utf8') : null
const visBak = existsSync(VISUAL) ? readFileSync(VISUAL, 'utf8') : null

const mod = await import('../lib/index.mjs')
const { archive, query, gcThumbs, restoreFromTrash, listTrash } = mod

try {
  /* ============ 1. /thumb 的 size 进缓存键 ============ */
  console.log('\n=== 1. 缩略图尺寸各管各的 ===')
  {
    // 必须挑一张「源图长边 > 720」的图：小图按长边缩放后两个尺寸结果一样大，
    // 那样测不出缓存键是否含尺寸（文件不同但内容相同，属于正常）。
    const items = JSON.parse(readFileSync(INDEX, 'utf8')).items || []
    const big = items
      .filter((i) => ['.png', '.jpg', '.jpeg', '.gif'].includes(i.ext) && i.size > 1024 * 1024)
      .sort((a, b) => b.size - a.size)[0]
    const one = big || items.find((i) => ['.png', '.jpg', '.jpeg', '.gif'].includes(i.ext))
    if (!one) {
      check('找到样例记录', false, '索引里没有图片')
    } else {
      const st = statSync(one.path)
      // thumbCachePath 未导出，用 makeThumb 落盘结果间接验证
      const a = await mod.makeThumb(one.path, 360)
      const b = await mod.makeThumb(one.path, 720)
      check('360 生成了缩略图', !!a)
      check('720 生成了缩略图', !!b)
      check('两个尺寸落在不同文件', a !== b, { a, b })
      if (a && b) {
        const sa = statSync(a).size
        const sb = statSync(b).size
        check('720 比 360 更大（不是复用了小图）', sb > sa, { s360: sa, s720: sb })
      }
    }
  }

  /* ============ 2. applyVisual 不覆盖 AI 登记 ============ */
  console.log('\n=== 2. 画面判定不推翻 AI 显式登记 ===')
  {
    // 样本必须取自「查询视图」：原始索引里还留着历史入库的逐帧 PNG，
    // 那些按新规则本来就该被拒收，拿来测会被正确地挡住，测不到本项。
    const items = query(new URLSearchParams({ drafts: '1' })).items
    const target = items.find((i) => i.source === 'scan' && i.isDraft === false)
    if (!target) {
      check('找到一条扫描态终稿', false)
    } else {
      // 显式登记为过程稿
      const r1 = archive({ path: target.path, isDraft: true })
      check('AI 标过程稿写入成功', r1.ok === true && r1.item.isDraft === true, r1.error)
      // 伪造一份 visual.json 说它是终稿，模拟画面判定跑完
      const vis = { items: { [target.path]: { isFinal: true, topic: 'x', realTime: '2026-12-01T00:00:00', timeFrom: 'filename', topicSize: 1 } } }
      writeFileSync(VISUAL, JSON.stringify(vis), 'utf8')
      // 触发 applyVisual（runVisual 需要 python，这里直接跑脚本再 apply 不可达，
      // 改用 makeThumb 之类的等价路径不可行 —— 直接调 runVisual 走真实链路）
      const rv = await mod.runVisual()
      const after = query(new URLSearchParams({ drafts: '1' })).items.find((i) => i.path === target.path)
      check('画面判定跑起来了或降级', rv.ok === true || rv.degraded === true, rv.error)
      check('AI 登记的过程稿没有被翻成终版', after && after.isDraft === true,
        after ? { isDraft: after.isDraft } : '记录不见了')
      // 收拾：改回终稿并恢复 visual.json
      archive({ path: target.path, isDraft: false })
      if (visBak !== null) writeFileSync(VISUAL, visBak, 'utf8')
    }
  }

  /* ============ 3. 逐帧 / 中文预览目录挡掉 ============ */
  console.log('\n=== 3. 逐帧 PNG 与 _预览 目录不入库 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' })).items
    const frames = all.filter((i) => /[-_]逐帧/.test(i.file) || /\/_预览\//.test(i.path))
    check('视图里没有逐帧 PNG', frames.length === 0, frames.slice(0, 5).map((i) => i.file))
    const gifType = all.filter((i) => i.type === 'GIF动图')
    if (gifType.length) {
      const pngs = gifType.filter((i) => i.ext === '.png')
      check('GIF动图类型下没有 PNG 逐帧', pngs.length === 0, pngs.slice(0, 5).map((i) => i.file))
      console.log('     GIF动图共', gifType.length, '条，全是 .gif：',
        gifType.every((i) => i.ext === '.gif'))
    } else {
      console.log('     （索引里没有 GIF动图类型，跳过）')
    }
  }

  /* ============ 4. 同图不同尺寸不抢终稿位 ============ */
  console.log('\n=== 4. 尺寸后缀不算两个主题 ===')
  {
    // 直接跑判定脚本，看「培训海报」是不是两个组都有终稿
    const out = `${ROOT}/visual.test.json`
    const r = spawnSync(PY, ['scripts/visual-final.py', '--index', INDEX, '--out', out], {
      encoding: 'utf8', windowsHide: true,
    })
    check('判定脚本跑通', r.status === 0, (r.stderr || '').slice(-300))
    if (r.status === 0 && existsSync(out)) {
      const v = JSON.parse(readFileSync(out, 'utf8'))
      const groups = {}
      for (const [p, info] of Object.entries(v.items || {})) {
        const k = info.groupTopic || info.topic
        groups[k] = groups[k] || { total: 0, final: 0 }
        groups[k].total++
        if (info.isFinal) groups[k].final++
      }
      const bad = Object.entries(groups).filter(([k, g]) => g.total > 1 && g.final === 0)
      check('没有「整组都是过程稿」的主题', bad.length === 0, bad.slice(0, 8))
      if (bad.length) console.log('     仍有空组：', JSON.stringify(bad.slice(0, 8)))
      // 尺寸后缀（-864 / -2160）要并进同一组：同图两个规格只留一张终稿，
      // 而不是各算一个主题、其中一个主题整组消失。
      const sizeGroups = Object.keys(groups).filter((k) => /-\d{3,4}$/.test(k))
      check('主题键里不再残留尺寸后缀', sizeGroups.length === 0, sizeGroups.slice(0, 8))
      rmSync(out, { force: true })
    }
  }

  /* ============ 5. 回收站可还原 ============ */
  console.log('\n=== 5. 回收站列出与还原 ===')
  {
    const t = listTrash()
    check('listTrash 返回 ok', t.ok === true, t.error)
    check('返回 batches 数组', Array.isArray(t.batches))
    // 造一个回收站文件，验证还原链路
    const stamp = 'SELFTEST-' + Date.now()
    const binDir = `${ROOT}/_回收站/${stamp}/面试稿`
    mkdirSync(binDir, { recursive: true })
    const fakeName = '还原测试-过程稿.png'
    // 拿一张真实图片复制进去，保证还原后能登记
    const items = JSON.parse(readFileSync(INDEX, 'utf8')).items || []
    const src = items.find((i) => i.ext === '.png')
    if (src) {
      writeFileSync(`${binDir}/${fakeName}`, readFileSync(src.path))
      const before = listTrash().batches.find((b) => b.batch === stamp)
      check('回收站能列出该批次', !!before && before.count === 1, before)
      const r = restoreFromTrash({ batch: stamp })
      check('还原返回 ok', r.ok === true, r.error)
      check('还原了 1 个文件', r.restored === 1, r)
      const landed = `H:/DSH/space/面试稿/${fakeName}`
      check('文件回到原工作区', existsSync(landed), landed)
      // 收拾
      try { rmSync(`H:/DSH/space/面试稿`, { recursive: true, force: true }) } catch (_e) {}
      try { rmSync(`${ROOT}/_回收站/${stamp}`, { recursive: true, force: true }) } catch (_e) {}
    } else {
      console.log('     （没有 png 样例，跳过还原验证）')
    }
  }

  /* ============ 6. 缩略图 GC ============ */
  console.log('\n=== 6. 无主缩略图可清理 ===')
  {
    mkdirSync(`${ROOT}/thumbs`, { recursive: true })
    const orphan = `${ROOT}/thumbs/__selftest_orphan__.jpg`
    writeFileSync(orphan, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const g = gcThumbs()
    check('gcThumbs 返回 ok', g.ok === true, g.error)
    check('孤儿缩略图被删掉', !existsSync(orphan))
    check('保留了还在用的缩略图', g.kept > 0, { kept: g.kept })
  }

  /* ============ 7. 搜索覆盖品牌/类型 ============ */
  console.log('\n=== 7. 搜索能命中品牌与类型 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' })).items
    const aType = (all[0] || {}).type
    if (aType && aType !== '其他') {
      const hit = query(new URLSearchParams({ q: aType }))
      check('按类型名能搜到', hit.items.length > 0, { q: aType, n: hit.items.length })
    } else {
      console.log('     （没有可测的类型，跳过）')
    }
    const aBrand = (all[0] || {}).brand
    const hitB = query(new URLSearchParams({ q: aBrand }))
    check('按品牌名能搜到', hitB.items.length > 0, { q: aBrand, n: hitB.items.length })
  }

  /* ============ 10. 签约海报整类排除 ============ */
  console.log('\n=== 10. 签约海报整类不收 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' }))
    check('视图内没有签约海报', !all.items.some((i) => i.type === '签约海报'),
      all.items.filter((i) => i.type === '签约海报').slice(0, 3).map((i) => i.file))
    check('统计里没有签约海报类型', !all.types['签约海报'], Object.keys(all.types))
    // 登记层也要拒收：拿一张真实存在的图，显式标成签约海报
    const probe = all.items.find((i) => i.ext === '.png')
    if (probe) {
      const r = archive({ path: probe.path, type: '签约海报' })
      check('显式标签约海报被拒收', r.ok === false && !!r.rejected, r.error)
    }
  }

  /* ============ 11. 过程稿标记与总览拼图不算终版 ============ */
  console.log('\n=== 11. 过程稿/总览拼图不进终版 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' })).items
    // 文件名带「过程稿」或「_原图」的，一律是过程稿
    const stage = all.filter((i) => /过程稿|_原图/.test(i.file))
    check('带过程稿/原图标记的都是过程稿',
      stage.every((i) => i.isDraft === true),
      stage.filter((i) => i.isDraft !== true).slice(0, 5).map((i) => i.file))
    // 总览 / 合集 / 拼图 / 对比预览 不是作品本身
    const overview = all.filter((i) => /总览|合集|拼图|对比预览/.test(i.file))
    check('总览拼图类都是过程稿',
      overview.every((i) => i.isDraft === true),
      overview.filter((i) => i.isDraft !== true).slice(0, 5).map((i) => i.file))
    // 主题键里不该留「过程稿」前缀，否则每张都自成一组
    const dirtyTopic = all.filter((i) => /过程稿/.test(String(i.topic || '')))
    check('主题键里没有「过程稿」残留', dirtyTopic.length === 0,
      dirtyTopic.slice(0, 5).map((i) => i.topic))
  }

  /* ============ 12. 扫描层也挡整类排除 ============ */
  console.log('\n=== 12. 扫描不会把整类排除的收进来 ===')
  {
    // 这条是回归：以前 scan 只查 ALLOWED_BRANDS，签约海报扫得进来，
    // 只能靠查询层挡，索引里会攒脏数据（实测扫完多出 17 条）。
    const raw = JSON.parse(readFileSync(INDEX, 'utf8')).items
    const signInIndex = raw.filter((i) => i.type === '签约海报')
    check('索引里没有签约海报', signInIndex.length === 0,
      signInIndex.slice(0, 5).map((i) => i.file))
    const zbInIndex = raw.filter((i) => i.type === '早报' || i.workspace === '早报')
    check('索引里没有早报', zbInIndex.length === 0, zbInIndex.slice(0, 3).map((i) => i.file))
    // 索引条数应等于视图条数（排除都在写入前完成，不该有「写了但看不见」的）
    const view = query(new URLSearchParams({ drafts: '1' }))
    check('索引条数 = 视图条数', raw.length === view.total,
      { index: raw.length, view: view.total })
  }

  /* ============ 13. 末尾批次号不参与主题键 ============ */
  console.log('\n=== 13. 同一套提示词只留最后一张 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' })).items
    const finals = all.filter((i) => i.isDraft !== true)
    // 去掉末尾编号 + 品牌后应唯一：门头_06/08/10/11/12 只能剩一个
    const seen = {}
    const dups = []
    for (const i of finals) {
      const base = String(i.file).replace(/\.[^.]+$/, '').replace(/[-_]\d{1,3}$/, '')
      const k = (i.brand || '') + '|' + base
      if (seen[k]) dups.push([k, seen[k], i.file])
      else seen[k] = i.file
    }
    check('去编号后没有重复终版', dups.length === 0, dups.slice(0, 5))
    // 同一主题键下只能有一个终版
    const byTopic = {}
    for (const i of finals) {
      const k = (i.brand || '') + '|' + (i.topic || '')
      byTopic[k] = (byTopic[k] || 0) + 1
    }
    const multi = Object.entries(byTopic).filter(([, n]) => n > 1)
    check('同主题只有一个终版', multi.length === 0, multi.slice(0, 5))
    // 具体样本：世家门头系列
    const mt = finals.filter((i) => i.brand === '世家' && /随时都能上手_门头/.test(String(i.topic || '')))
    check('世家门头系列只留 1 张', mt.length === 1, mt.map((i) => i.file))
    if (mt.length === 1) console.log('     留下的是:', mt[0].file)
    const jm = finals.filter((i) => /加盟政策向/.test(i.file))
    check('加盟政策向系列只留 1 张', jm.length === 1, jm.map((i) => i.file))
    if (jm.length === 1) console.log('     留下的是:', jm[0].file)
  }

  /* ============ 9. 品牌素材目录即权威归属 ============ */
  console.log('\n=== 9. 品牌元素目录直接定归属 ===')
  {
    // H:/资料库/品牌元素/<品牌>/ 下的文件，文件名再离谱也要按目录判品牌。
    // 反例：'门店.png' 两个品牌同名、'TT Image 2.5_....png' 是完全无信息的机器名。
    const CASES = [
      ['H:/资料库/品牌元素/世家/门店.png', '世家'],
      ['H:/资料库/品牌元素/住德/门店.png', '住德'],
      ['H:/资料库/品牌元素/世家/店内.png', '世家'],
      ['H:/资料库/品牌元素/住德/店内.png', '住德'],
      ['H:/资料库/品牌元素/世家/TT Image 2.5_1793165716045_0.png', '世家'],
      ['H:/资料库/品牌元素/住德/工牌.png', '住德'],
    ]
    for (const [p, exp] of CASES) {
      if (!existsSync(p)) { console.log('     跳过（不存在）', p.split('/').pop()); continue }
      const r = archive({ path: p, source: 'scan' })
      // 白名单只收爱屿，世家/住德会被拒收——但 rejected 里带着判出来的品牌
      const got = r.ok ? r.item.brand : (r.rejected && r.rejected.brand)
      check(p.split('/').slice(-2).join('/') + ' 判为 ' + exp, got === exp, { got })
    }
  }

  /* ============ 8. 登记层白名单 ============ */
  console.log('\n=== 8. 登记层就挡掉非爱屿 ===')
  {
    // 同样从查询视图取样本，避开历史遗留的逐帧记录
    const ai = query(new URLSearchParams({ drafts: '1' })).items.find((i) => i.brand === '爱屿')
    if (ai) {
      // 三大品牌放开后，世家/住德可以正常登记
      const r = archive({ path: ai.path, brand: '世家', type: '五虎榜单' })
      check('显式标世家可以登记', r.ok === true, r.error)
      // 早报仍属整类排除
      const r2 = archive({ path: ai.path, brand: '爱屿', type: '早报' })
      check('显式标早报被拒收', r2.ok === false && !!r2.rejected, r2.error)
      // 郑州地铁 IP 记「其他」，仍在白名单外
      const r4 = archive({ path: ai.path, brand: '其他', type: '活动海报' })
      check('显式标其他被拒收', r4.ok === false && !!r4.rejected, r4.error)
      const r3 = archive({ path: ai.path })
      check('正常爱屿图仍能登记', r3.ok === true, r3.error)
    }
  }
} finally {
  if (idxBak !== null) writeFileSync(INDEX, idxBak, 'utf8')
  if (visBak !== null) writeFileSync(VISUAL, visBak, 'utf8')
  console.log('\n  已恢复索引与 visual.json')
}

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)
process.exit(fail === 0 ? 0 : 1)
