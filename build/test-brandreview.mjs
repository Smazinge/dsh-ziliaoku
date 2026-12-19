/** Deterministic brand-review regression: temporary index, fake host registry and HTTP. */
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { createFixtureHarness } from './selftest.mjs'

const h = await createFixtureHarness('test-brandreview')
const { m, check } = h
try {
  h.apply()
  console.log('=== Brand evidence priority ===')
  for (const [path, brand, source] of [
    ['H:/资料库/品牌元素/世家/门店.png', '世家', 'asset-dir'],
    ['H:/资料库/品牌元素/住德/工牌.png', '住德', 'asset-dir'],
    ['H:/DSH/space/爱屿签约海报/成品/爱屿-签约-华钻店.png', '爱屿', 'filename'],
    ['H:/DSH/space/爱屿签约海报/成品/华钻店.png', '爱屿', 'path'],
  ]) {
    const result = m.inferBrandWithSource('爱屿签约海报', path)
    check(`${brand}/${source} evidence inferred`, result.brand === brand && result.source === source, result)
  }
  for (const [source, expected] of [['asset-dir', false], ['filename', false], ['path', true], ['workspace', true]]) {
    check(`${source} review=${expected}`, m.needsBrandReview({ brandSource: source }) === expected)
  }
  check('missing evidence needs review', m.needsBrandReview({}) === true)
  check('manual confirmation overrides weak evidence', m.needsBrandReview({ brandSource: 'path', brandConfirmed: true }) === false)

  console.log('=== Empty queue/list and binding API authentication ===')
  let queue = m.brandReviewQueue()
  check('empty queue is valid', queue.ok && queue.count === 0 && queue.items.length === 0)
  check('empty confirmation list always rejects', m.confirmBrand({ items: [] }).ok === false)
  let r = await h.call('/confirm', 'POST', { items: [] })
  check('HTTP empty confirmation list rejects without scan dependency', r.status === 200 && r.json.ok === false, r)
  const empty = await h.call('/workspaces')
  check('empty workspace list succeeds', empty.status === 200 && empty.json.workspaces.length === 0)
  h.setAuth('missing')
  r = await h.call('/workspaces', 'POST', { workspaceIds: [], revision: empty.json.revision })
  check('unauthenticated binding mutation rejects before disk write', r.status === 401 && !existsSync(join(h.root, 'workspace-bindings.json')), r)
  h.setAuth('guest')
  r = await h.call('/workspaces')
  check('non-owner binding read rejects', r.status === 403, r)
  h.setAuth('owner')

  console.log('=== Seeded weak/strong evidence queue ===')
  const ws = h.workspace('brand-art', '爱屿活动海报')
  const weak = h.file(join(ws, '成品', '门店-2026-12-11.png'))
  h.file(join(ws, '成品', '爱屿-招募-2026-12-11.png'))
  const snap = await h.call('/workspaces')
  r = await h.call('/workspaces', 'POST', { workspaceIds: ['brand-art'], revision: snap.json.revision })
  check('owner binds fixture workspace', r.status === 200 && r.json.boundCount === 1, r)
  const scan = m.scan({})
  check('fixture scan creates two deterministic records', scan.ok && scan.added === 2, scan)
  queue = m.brandReviewQueue()
  check('only weak fixture enters queue', queue.count === 1 && queue.items[0].path === weak, queue)
  check('queue excludes strong and confirmed evidence', queue.items.every((it) => m.needsBrandReview(it) && !it.brandConfirmed))
  const all = m.query(new URLSearchParams({ drafts: '1' }))
  const review = m.query(new URLSearchParams({ drafts: '1', review: '1' }))
  check('query review count equals queue count', all.review === queue.count && review.count === review.review && review.count === 1)
  check('review query includes only weak evidence', review.items.every(m.needsBrandReview))

  console.log('=== Invalid brand, confirmation and rescan ===')
  const target = queue.items[0]
  const invalid = m.confirmBrand({ items: [{ id: target.id, brand: '郑州地铁' }] })
  check('invalid brand skipped without changing queue', invalid.ok && invalid.changed === 0 && invalid.missing.length === 1 && m.brandReviewQueue().count === 1, invalid)
  const missing = m.confirmBrand({ items: [{ id: 'absent-fixture', brand: '世家' }] })
  check('missing fixture ID reported', missing.changed === 0 && missing.missing.includes('absent-fixture'))
  r = await h.call('/confirm', 'POST', { items: [{ id: target.id, brand: '世家' }] })
  check('HTTP confirm reports changed=1', r.status === 200 && r.json.changed === 1, r)
  check('confirmed record leaves queue', m.brandReviewQueue().count === 0)
  const confirmed = m.query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === target.id)
  check('confirmed brand retained in view', confirmed?.brand === '世家')
  check('manual confirmation metadata stored', confirmed?.brandConfirmed === true && confirmed?.brandSource === 'manual')
  const repeat = m.scan({})
  const after = m.query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === target.id)
  check('rescan is idempotent', repeat.ok && repeat.added === 0 && repeat.total === 2, repeat)
  check('rescan does not overwrite confirmed brand', after?.brand === '世家' && after?.brandConfirmed === true && after?.brandSource === 'manual', after)
  check('empty list rejects after queue drains', m.confirmBrand({ items: [] }).ok === false)
  console.log('SKIP production review queue and production scan: all confirmation cases use seeded fixtures')
  h.summary()
} finally { h.close() }
