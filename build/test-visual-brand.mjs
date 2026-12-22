/**
 * 视觉候选识别 + 人工确认 + Agent 通道的隔离回归。
 *
 * 用假服务，不连任何真实模型、不消耗额度、不碰真实索引。
 * 验证：auto 永不选付费 Agent、候选不自动改品牌、只有人工确认才写入。
 */
import { join } from 'node:path'
import { createFixtureHarness } from './selftest.mjs'

// 场景一：无模型配置时，普通扫描可用；显式要求 Agent 通道但宿主没有图片模型能力时明确拒绝
{
  const h = await createFixtureHarness('test-visual-disabled')
  const { m, check } = h
  try {
    h.apply()
    const ws = h.workspace('vision-art', '爱屿活动海报')
    h.file(join(ws, '成品', '门店-2026-12-11.png'))
    const snap = await h.call('/workspaces')
    const r = await h.call('/workspaces', 'POST', { workspaceIds: ['vision-art'], revision: snap.json.revision })
    check('bind fixture workspace', r.status === 200 && r.json.boundCount === 1, r)
    const scan = m.scan({})
    check('scan works without model config', scan.ok && scan.added === 1, scan)
    const record = m.query(new URLSearchParams({ drafts: '1' })).items[0]
    const denied = await m.classifyVisualBrand({ ids: [record.id], limit: 1, engine: 'agent' })
    check('explicit agent classify rejected when host has no image model', denied.ok === false && /没有图片模型能力/.test(denied.error), denied)
    check('auto engine never selects paid agent even if available',
      m.chooseVisualEngine('auto', { ocr: false, rule: true, agent: true }) === 'rule', m.chooseVisualEngine)
    check('auto prefers ocr then weak color rule',
      m.chooseVisualEngine('auto', { ocr: true, rule: true, agent: true }) === 'ocr'
      && m.chooseVisualEngine('auto', { ocr: false, rule: true, agent: true }) === 'rule')
    check('explicit opt-in can select agent', m.chooseVisualEngine('agent', { ocr: true, rule: true, agent: true }) === 'agent')
    h.summary()
  } finally { h.close() }
}

// 场景二：显式选择 Agent 图片模型时可识别；候选不改索引，人工确认才写入
{
  const h = await createFixtureHarness('test-visual-agent')
  const { m, check } = h
  let streamCalls = 0
  try {
    h.setService('llm', {
      async resolveModelInfo(provider, model) { return { provider, model, inputModalities: ['image'] } },
      async *stream(options) {
        streamCalls++
        const hasImage = options.messages[0].content.some((part) => part.type === 'image')
        check('agent stream includes image block', hasImage === true, options.messages[0].content.map((p) => p.type))
        yield { type: 'text-delta', text: '{"brand":"世家","color":"橙色","confidence":0.88,"reason":"画面主色橙"}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    h.setService('attachments', { async saveImage() { return { attachmentId: 'fixture-image', mediaType: 'image/png', bytes: 70, width: 1, height: 1 } } })
    h.setService('agentDefaultModel', { currentSelection() { return { provider: 'fixture-vision', model: 'vision-model' } } })
    h.apply()
    const ws = h.workspace('vision-art', '爱屿活动海报')
    h.file(join(ws, '成品', '门店-2026-12-11.png'))
    const snap = await h.call('/workspaces')
    const bind = await h.call('/workspaces', 'POST', { workspaceIds: ['vision-art'], revision: snap.json.revision })
    check('bind fixture workspace', bind.status === 200 && bind.json.boundCount === 1, bind)
    const scan = m.scan({})
    check('fixture scan creates one record', scan.ok && scan.added === 1, scan)
    const record = m.query(new URLSearchParams({ drafts: '1' })).items[0]

    const result = await m.classifyVisualBrand({ ids: [record.id], limit: 1, engine: 'agent', signal: { aborted: false } })
    check('explicit agent channel classifies', result.ok === true && result.analyzed === 1
      && result.candidates[0].candidate.brand === '世家' && streamCalls === 1, { result, streamCalls })
    const after = m.query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === record.id)
    check('agent candidate does not auto-change brand', after.brandConfirmed !== true && after.brand === record.brand, after)
    m.storeVisualBrandCandidates(result.candidates)
    const pending = m.readVisualBrandCandidates()
    check('candidate persisted for review', Array.isArray(pending) && pending.length === 1 && pending[0].id === record.id, pending)
    const confirmed = m.confirmVisualBrand({ id: record.id, brand: '世家', type: '招聘海报' })
    check('explicit confirm changes brand/category and locks it', confirmed.ok === true && confirmed.changed === 1 && confirmed.typeChanged === 1, confirmed)
    const locked = m.query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === record.id)
    check('confirmed brand is manual and final', locked.brand === '世家' && locked.brandConfirmed === true
      && locked.brandSource === 'manual' && locked.type === '招聘海报', locked)
    check('candidate removed after confirm', m.readVisualBrandCandidates().length === 0)
    const repeat = m.scan({})
    const afterRescan = m.query(new URLSearchParams({ drafts: '1' })).items.find((it) => it.id === record.id)
    check('rescan does not overwrite visually-confirmed brand', repeat.ok && afterRescan.brand === '世家'
      && afterRescan.brandConfirmed === true, { repeat, afterRescan })
    const bulk = await m.classifyVisualBrand({ limit: 8, engine: 'agent', signal: { aborted: false } })
    check('no ids means no bulk paid classify', bulk.ok === false && /明确指定/.test(bulk.error), bulk)
    console.log('SKIP real provider calls: agent llm is stubbed')
    h.summary()
  } finally { h.close() }
}
