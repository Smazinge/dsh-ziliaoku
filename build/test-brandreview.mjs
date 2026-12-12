/**
 * 待确认品牌（B 方案）专项回归。
 *
 * 用法：ELECTRON_RUN_AS_NODE=1 "H:/DSH/程序/DeepSeek Harness.exe" build/test-brandreview.mjs
 *
 * 会备份并恢复真实索引。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const INDEX = 'H:/DSH/space/资料库/index.json'
let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)) }
}

const bak = existsSync(INDEX) ? readFileSync(INDEX, 'utf8') : null

const m = await import('../lib/index.mjs')
const { brandReviewQueue, confirmBrand, query, inferBrandWithSource, needsBrandReview } = m

try {
  console.log('\n=== 1. 证据来源分级 ===')
  {
    const cases = [
      ['H:/资料库/品牌元素/世家/门店.png', '世家', 'asset-dir'],
      ['H:/资料库/品牌元素/住德/工牌.png', '住德', 'asset-dir'],
      ['H:/DSH/space/爱屿签约海报/成品/爱屿-签约-华钻店.png', '爱屿', 'filename'],
      ['H:/DSH/space/爱屿签约海报/成品/华钻店.png', '爱屿', 'path'],
    ]
    for (const [p, expBrand, expSrc] of cases) {
      const r = inferBrandWithSource('爱屿签约海报', p)
      check(p.split('/').slice(-2).join('/') + ' → ' + expBrand + '/' + expSrc,
        r.brand === expBrand && r.source === expSrc, r)
    }
  }

  console.log('\n=== 2. 只有弱证据才进待确认 ===')
  {
    check('asset-dir 不用确认', needsBrandReview({ brandSource: 'asset-dir' }) === false)
    check('filename 不用确认', needsBrandReview({ brandSource: 'filename' }) === false)
    check('path 需要确认', needsBrandReview({ brandSource: 'path' }) === true)
    check('workspace 需要确认', needsBrandReview({ brandSource: 'workspace' }) === true)
    check('无来源需要确认', needsBrandReview({}) === true)
    check('人工确认过就不用', needsBrandReview({ brandSource: 'path', brandConfirmed: true }) === false)
  }

  console.log('\n=== 3. 队列与实际数据一致 ===')
  {
    const q = brandReviewQueue()
    check('队列返回 ok', q.ok === true)
    // 队列可能本来就空（用户已全部确认完），这是正常状态；
    // 有内容时再校验内容质量，不把「空队列」判成失败。
    check('队列返回结构正确', Array.isArray(q.items) && typeof q.count === 'number', { count: q.count })
    console.log('     待确认', q.count, '条，来源分布', JSON.stringify(q.bySource))
    check('队列里都是弱证据', q.items.every((it) => needsBrandReview(it)), '混入了强证据记录')
    check('队列不含已确认的', !q.items.some((it) => it.brandConfirmed === true))
  }

  console.log('\n=== 4. review=1 查询过滤 ===')
  {
    const all = query(new URLSearchParams({ drafts: '1' }))
    const rev = query(new URLSearchParams({ drafts: '1', review: '1' }))
    check('普通查询有 review 计数', typeof all.review === 'number', { review: all.review })
    check('review 计数与队列一致',
      all.review === brandReviewQueue().count, { a: all.review, b: brandReviewQueue().count })
    check('review=1 只给待确认的', rev.items.every((it) => needsBrandReview(it)))
    check('review=1 条数等于计数', rev.count === rev.review, { count: rev.count, review: rev.review })
  }

  console.log('\n=== 5. 确认后从队列消失且不被重算覆盖 ===')
  {
    const q = brandReviewQueue()
    const target = q.items[0]
    if (!target) {
      // 没有待确认记录时跳过这组（用户已全部人工确认完属正常）
      console.log('     跳过：待确认队列为空')
    } else {
      const beforeBrand = target.brand
      const r = confirmBrand({ items: [{ id: target.id, brand: '世家' }] })
      check('确认返回 changed=1', r.ok === true && r.changed === 1, r)
      const after = query(new URLSearchParams({ drafts: '1', review: '1' }))
      check('确认后不在待确认里', !after.items.some((it) => it.id === target.id))
      const item = query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === target.id)
      check('品牌已改为世家', item && item.brand === '世家', item && item.brand)
      check('标记为人工确认', item && item.brandConfirmed === true && item.brandSource === 'manual')
      // 全部确认后队列应变空
      const rest = brandReviewQueue()
      check('队列少了 1 条', rest.count === q.count - 1, { before: q.count, after: rest.count })
      // 还原
      confirmBrand({ items: [{ id: target.id, brand: beforeBrand }] })
      console.log('     （已还原该条品牌为', beforeBrand, '）')
    }
  }

  console.log('\n=== 6. 非法品牌被拒 ===')
  {
    const q = brandReviewQueue()
    const t = q.items[0]
    if (t) {
      const r = confirmBrand({ items: [{ id: t.id, brand: '郑州地铁' }] })
      check('非法品牌值被跳过', r.missing.length > 0 && r.changed === 0, r)
      const r2 = confirmBrand({ items: [] })
      check('空列表被拒', r2.ok === false)
    }
  }
} finally {
  if (bak !== null) {
    writeFileSync(INDEX, bak, 'utf8')
    console.log('\n  已恢复索引')
  }
}

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)
process.exit(fail === 0 ? 0 : 1)
