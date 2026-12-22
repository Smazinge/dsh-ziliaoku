#!/usr/bin/env node
'use strict'

// Run from the bundle: node build/test-binding-ui.cjs
// No React installation, browser, server, real timers or user data are needed.
// Evaluate the unmodified client module and drive the component registered in main.
// Covers the workspace-binding panel UI and the 资料库/设置 tab split.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const clientPath = path.resolve(__dirname, '../lib/client.js')
const source = fs.readFileSync(clientPath, 'utf8')
const WORKSPACES = '/api/dsh-ziliaoku/workspaces'
const FOLDERS = '/api/dsh-ziliaoku/folders'
const copy = (value) => JSON.parse(JSON.stringify(value))
const rows = [
  { id: 'a', name: 'Alpha', path: '/alpha', bound: true, available: true, registered: true, indexed: 4 },
  { id: 'b', name: 'Beta', path: '/beta', bound: false, available: true, registered: true, indexed: 0 },
  { id: 'dead', name: 'Dead', path: '/dead', bound: true, available: false, registered: false, indexed: 6, reason: '目录不存在' },
]
function listing(revision = 'r1', ids = ['a', 'dead'], configured = true) {
  return { ok: true, configured, revision, boundCount: ids.length,
    workspaces: rows.map((row) => ({ ...row, bound: ids.includes(row.id) })) }
}
function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => copy(body) }
}
function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}
function descendants(node, result = []) {
  if (!node || typeof node !== 'object') return result
  result.push(node)
  for (const child of node.children || []) descendants(child, result)
  return result
}
function text(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node !== 'object') return String(node)
  return (node.children || []).map(text).join('')
}
const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b)
  && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))

function harness({ pickerPath = null, indexItems: initialItems = [], docResponse: initialDoc = null, indexResponder: initialIndexResponder = null, visualResponder: initialVisual = null, confirmResponder: initialConfirm = null } = {}) {
  const hooks = [], requests = [], queue = [], cleanups = [], listeners = new Map(), timers = new Map()
  let selectedPath = pickerPath
  let hookIndex = 0, dirty = true, tree, component, effects = [], timerId = 0
  // 夹具：索引条目与文档正文（面板按需读一次）
  let indexItems = initialItems
  let docResponse = initialDoc || { ok: true, kind: 'markdown', text: '', truncated: false }
  let indexResponder = initialIndexResponder
  let visualResponder = initialVisual
  let confirmResponder = initialConfirm
  function slot(kind) {
    const index = hookIndex++
    if (!hooks[index]) hooks[index] = { kind }
    assert.equal(hooks[index].kind, kind, 'hook order must remain stable')
    return hooks[index]
  }
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity)
        .filter((child) => child !== null && child !== undefined && typeof child !== 'boolean') }
    },
    useState(initial) {
      const state = slot('state')
      if (!('value' in state)) {
        state.value = typeof initial === 'function' ? initial() : initial
        state.set = (update) => {
          const next = typeof update === 'function' ? update(state.value) : update
          if (!Object.is(next, state.value)) { state.value = next; dirty = true }
        }
      }
      return [state.value, state.set]
    },
    useMemo(fn, deps) {
      const memo = slot('memo')
      if (!sameDeps(memo.deps, deps)) { memo.value = fn(); memo.deps = deps }
      return memo.value
    },
    useRef(initial) {
      const ref = slot('ref')
      if (!('value' in ref)) ref.value = { current: initial }
      return ref.value
    },
    useCallback(fn, deps) {
      const memo = slot('callback')
      if (!sameDeps(memo.deps, deps)) { memo.value = fn; memo.deps = deps }
      return memo.value
    },
    useEffect(fn, deps) {
      const effect = slot('effect')
      if (!sameDeps(effect.deps, deps)) {
        effect.deps = deps
        effects.push(() => {
          if (effect.cleanup) effect.cleanup()
          effect.cleanup = fn()
        })
      }
    },
  }
  function setTimer(fn) { timers.set(++timerId, fn); return timerId }
  const window = {
    confirm: () => false,
    setTimeout: setTimer, clearTimeout: (id) => timers.delete(id),
    setInterval: setTimer, clearInterval: (id) => timers.delete(id),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
  }
  const document = {
    body: {}, documentElement: { dataset: {} }, querySelector: () => null,
    head: { appendChild() {} }, createElement: () => ({ dataset: {}, remove() {} }),
  }
  let indexReqCount = 0
  let visualEnginePref = 'ocr'
  const fetch = async (url, options = {}) => {
    const method = options.method || 'GET'
    requests.push({ url, method, options })
    if (url === '/api/dsh-ziliaoku/visual-setup' && method === 'POST') {
      const body = JSON.parse(options.body || '{}')
      if (body.action === 'visual_engine') {
        if (!['auto', 'ocr', 'rule', 'agent'].includes(body.engine)) return response(400, { ok: false, error: 'bad engine' })
        visualEnginePref = body.engine
        return response(200, { ok: true, visualEngine: visualEnginePref, preference: visualEnginePref })
      }
      if (body.action === 'ocr_install') return response(200, { ok: true, installed: true, hint: 'OCR 运行时已就绪' })
      if (body.action === 'setup') {
        const pref = visualEnginePref
        return response(200, {
          ok: true, ready: true, recommended: pref === 'auto' ? 'ocr' : pref, preference: pref,
          agent: { ready: true, provider: 'fixture-vision', model: 'vision-model', reason: '当前模型支持图片输入' },
          ocr: { ready: true, bundled: false, reason: 'PP-OCRv4 文字识别可用（插件数据目录运行时）' },
          rule: { ready: true, reason: '颜色规则可用（弱线索，需人工确认）' },
          hint: '已选择 PP-OCRv4 文字识别。',
        })
      }
      return response(400, { ok: false, error: 'unknown action' })
    }
    if (url === '/api/dsh-ziliaoku/visual-brand' && method === 'POST') {
      const body = JSON.parse(options.body || '{}')
      if (body.action === 'pending') return response(200, { ok: true, count: 0, candidates: [] })
      if (body.action === 'classify') return visualResponder
        ? visualResponder(body)
        : response(400, { ok: false, error: '视觉识别未启用' })
      if (body.action === 'confirm') return confirmResponder
        ? confirmResponder(body)
        : response(400, { ok: false, error: '没有候选' })
    }
    if (url.startsWith('/dsh-ziliaoku/index?') && method === 'GET') {
      if (indexResponder) return indexResponder(url, options, ++indexReqCount)
      const brands = {}, types = {}
      for (const item of indexItems) {
        const brand = item.brand || '其他', type = item.type || '其他'
        brands[brand] = (brands[brand] || 0) + 1
        types[type] = (types[type] || 0) + 1
      }
      return response(200, {
        items: indexItems, brands, types,
        total: indexItems.length, count: indexItems.length,
      })
    }
    if (url.startsWith('/dsh-ziliaoku/text?') && method === 'GET') {
      return response(200, docResponse)
    }
    const expected = queue.shift()
    assert.ok(expected, 'unexpected request: ' + method + ' ' + url)
    assert.ok(url === WORKSPACES || url === FOLDERS || url === '/api/dsh-ziliaoku/index-clear', 'only fixture API routes are allowed')
    assert.equal(method, expected.method, 'request order')
    return expected.result
  }
  let definition
  window.__ModuleLoader__ = { load(value) { definition = value } }
  const sandbox = vm.createContext({
    window, document, fetch, URLSearchParams, AbortController, console,
    navigator: { clipboard: { writeText: async () => {} } },
    getComputedStyle: () => ({ color: 'rgb(0,0,0)', backgroundColor: 'rgb(255,255,255)' }),
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval: setTimer, clearInterval: (id) => timers.delete(id),
  })
  vm.runInContext(source, sandbox, { filename: clientPath })
  assert.equal(definition.id, 'dsh-ziliaoku')
  const slots = {
    inject(_name, fn) {
      const result = fn()
      if (result && typeof result[Symbol.iterator] === 'function') [...result]
    },
    register(meta, comp) { if (meta.name === 'main' && meta.key === 'ziliao') component = comp; return {} },
  }
  definition.factory((name) => {
    assert.equal(name, 'react', 'client dependencies must be explicit')
    return React
  }).apply({
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
    locale: { register() {}, bind: () => (key) => key }, slots,
    get(name) {
      if (name === 'slots') return slots
      assert.equal(name, 'uiWorkspace')
      return { pickDirectory: async () => selectedPath }
    },
  })
  assert.equal(typeof component, 'function', 'actual main slot component must be registered')

  function render() {
    for (let pass = 0; dirty; pass++) {
      assert.ok(pass < 25, 'render/effect loop did not settle')
      dirty = false; hookIndex = 0; effects = []
      tree = component({ t: (key) => key, ctx: { get(name) { assert.equal(name, 'uiWorkspace'); return { pickDirectory: async () => selectedPath } } } })
      for (const effect of effects) effect()
    }
    return tree
  }
  const api = {
    requests,
    enqueue(method, result) { queue.push({ method, result }) },
    render,
    async flush() {
      // Explicitly drain microtasks and renders, including async fetch/json/load chains.
      for (let i = 0; i < 12; i++) { await new Promise((done) => setImmediate(done)); render() }
    },
    async runTimers() {
      for (const fn of [...timers.values()]) { try { await fn() } catch (_e) {} }
      await api.flush()
    },
    find(predicate, message = 'expected rendered element') {
      render()
      const found = descendants(tree).find(predicate)
      assert.ok(found, message)
      return found
    },
    all(predicate) { render(); return descendants(tree).filter(predicate) },
    button(label) { return api.find((node) => node.type === 'button' && text(node) === label, 'button: ' + label) },
    tab(name) {
      const key = name === 'library' ? 'tab.library' : 'tab.settings'
      api.click(api.find((node) => node.type === 'button' && node.props.role === 'tab'
        && text(node).indexOf(key) === 0, 'tab: ' + name))
      return api
    },
    checkbox(name) { return api.find((node) => node.type === 'input' && node.props.type === 'checkbox'
      && node.props['aria-label'] === '绑定工作区 ' + name, 'checkbox: ' + name) },
    click(node) {
      // Native disabled buttons do not dispatch click events.
      if (node.props.disabled) return false
      assert.equal(typeof node.props.onClick, 'function')
      node.props.onClick({ stopPropagation() {} })
      render()
      return true
    },
    change(node, target) {
      assert.ok(!node.props.disabled, 'cannot change a disabled input')
      node.props.onChange({ target }); render()
    },
    search(value) { api.change(api.find((node) => node.props['aria-label'] === '搜索工作区'), { value }) },
    escape() {
      for (const fn of [...listeners.get('keydown') || []]) fn({ key: 'Escape' })
      render()
    },
    isOpen() { return api.all((node) => node.props.role === 'region' && node.props['aria-label'] === '工作区选择').length === 1 },
    status() { return text(api.find((node) => node.props.className === 'zl-bind-status' && node.props.role === 'status' && !node.props['aria-label'])) },
    clearStatus() { return text(api.find((node) => node.props['aria-label'] === '清空索引状态')) },
    setConfirm(fn) { window.confirm = fn },
    localStatus() { return text(api.find((node) => node.props.className === 'zl-bind-status zl-local-status' && node.props.role === 'status')) },
    pageText() { render(); return text(tree) },
    workspaceRequests() { return requests.filter((request) => request.url === WORKSPACES) },
    folderRequests() { return requests.filter((request) => request.url === FOLDERS) },
    setPickerPath(value) { selectedPath = value },
    setIndexItems(value) { indexItems = Array.isArray(value) ? value : [] },
    setIndexResponder(fn) { indexResponder = fn; indexReqCount = 0 },
    setVisualResponder(fn) { visualResponder = fn },
    setConfirmResponder(fn) { confirmResponder = fn },
    setDocResponse(value) { docResponse = value },
    async open(result = response(200, listing())) {
      api.tab('settings')
      api.enqueue('GET', result)
      api.click(api.button('勾选 DSH 工作区'))
      await api.flush()
      assert.ok(api.isOpen())
    },
    dispose() {
      assert.equal(queue.length, 0, 'all queued responses must have been consumed')
      for (const hook of hooks) if (hook.cleanup) hook.cleanup()
      for (const cleanup of cleanups.reverse()) cleanup()
      assert.equal(listeners.get('keydown')?.size || 0, 0, 'keydown effect cleanup')
      assert.equal(timers.size, 0, 'all mocked timers must be cleaned up')
    },
  }
  render()
  return api
}

let passed = 0
async function test(name, run, options = {}) {
  const ui = harness(options)
  try {
    await ui.flush()
    await run(ui)
    ui.dispose()
    console.log('PASS ' + name)
    passed++
  } catch (error) {
    error.message = name + ': ' + error.message
    throw error
  }
}

async function main() {
  await test('reset is filter-only and backup source collapses as one section', async (ui) => {
    assert.equal(ui.button('重置筛选').props.title, '只清空搜索、品牌、类型和时间筛选，不动索引')
    ui.tab('settings')
    assert.ok(ui.button('一键清空索引'))
    assert.ok(ui.button('收起资料来源'))
    ui.click(ui.button('收起资料来源'))
    assert.match(ui.pageText(), /资料来源已收起/)
    assert.equal(ui.all((node) => node.type === 'button' && text(node) === '勾选 DSH 工作区').length, 0)
    assert.equal(ui.all((node) => node.type === 'button' && text(node) === '浏览本地文件夹').length, 0)
    assert.ok(ui.button('一键清空索引'), 'clear stays visible while collapsed')
    ui.click(ui.button('展开资料来源'))
    assert.ok(ui.button('勾选 DSH 工作区'))
    assert.ok(ui.button('浏览本地文件夹'))
  })
  await test('clear index cancellation sends no mutation', async (ui) => {
    ui.tab('settings')
    ui.enqueue('GET', response(200, { ok: true, count: 435, revision: 'clear-r1' }))
    let confirmation = ''
    ui.setConfirm((message) => { confirmation = message; return false })
    ui.click(ui.button('一键清空索引'))
    await ui.flush()
    assert.match(confirmation, /全部 435 条索引/)
    assert.match(confirmation, /不删除原图、不改来源设置/)
    assert.equal(ui.requests.filter((r) => r.method === 'POST' && r.url.includes('index-clear')).length, 0)
    assert.match(ui.clearStatus(), /已取消/)
  })
  await test('confirmed clear posts revision once and independently verifies zero', async (ui) => {
    ui.tab('settings')
    ui.setConfirm(() => true)
    ui.enqueue('GET', response(200, { ok: true, count: 7, revision: 'clear-r1' }))
    const pending = deferred()
    ui.enqueue('POST', pending.promise)
    ui.enqueue('GET', response(200, { ok: true, count: 0, revision: 'clear-r2' }))
    ui.click(ui.button('一键清空索引'))
    await ui.flush()
    assert.equal(ui.button('清空中…').props.disabled, true)
    assert.equal(ui.click(ui.button('清空中…')), false)
    pending.resolve(response(200, { ok: true, removed: 7, backupPath: 'fixture-backup.json' }))
    await ui.flush()
    const requests = ui.requests.filter((r) => r.url === '/api/dsh-ziliaoku/index-clear')
    assert.deepEqual(requests.map((r) => r.method), ['GET', 'POST', 'GET'])
    assert.deepEqual(JSON.parse(requests[1].options.body), { confirmed: true, revision: 'clear-r1' })
    assert.match(ui.clearStatus(), /已清空 7 条索引/)
    assert.match(ui.clearStatus(), /fixture-backup.json/)
  })
  await test('clear conflict reports failure without retrying', async (ui) => {
    ui.tab('settings')
    ui.setConfirm(() => true)
    ui.enqueue('GET', response(200, { ok: true, count: 3, revision: 'old' }))
    ui.enqueue('POST', response(409, { ok: false, error: '索引已变化' }))
    ui.click(ui.button('一键清空索引'))
    await ui.flush()
    assert.match(ui.clearStatus(), /索引已变化/)
    assert.equal(ui.requests.filter((r) => r.method === 'POST' && r.url.includes('index-clear')).length, 1)
  })
  await test('local folder picker cancel is a no-op; selection posts only the chosen absolute path', async (ui) => {
    await ui.open()
    assert.equal(ui.button('浏览本地文件夹').props.disabled, false)
    assert.equal(ui.all((node) => node.props.className === 'zl-bind-row' && text(node).includes('本地文件夹')).length, 1)
    const before = ui.requests.length
    ui.click(ui.button('浏览本地文件夹'))
    await ui.flush()
    assert.equal(ui.localStatus(), '已取消，没有更改本地文件夹来源。')
    assert.equal(ui.requests.length, before, 'cancel does not POST')
  })

  await test('local folder selection is separate from DSH workspace selection', async (ui) => {
    await ui.open()
    const selectedPath = 'C:/fixture/local-art'
    ui.setPickerPath(selectedPath)
    const beforeWorkspacePosts = ui.workspaceRequests().filter((request) => request.method === 'POST').length
    ui.enqueue('GET', response(200, listing('r1')))
    ui.enqueue('POST', response(200, { ok: true, removed: 0, backupPath: 'fixture-backup' }))
    ui.enqueue('GET', response(200, { ...listing('r2'), folders: [{ id: 'local-a', name: 'local-art', path: selectedPath, available: true, indexed: 0 }] }))
    ui.click(ui.button('浏览本地文件夹'))
    await ui.flush()
    assert.equal(ui.folderRequests().length, 1, JSON.stringify({ requests: ui.requests.map((r) => [r.method,r.url]), status: ui.status(), page: ui.pageText().slice(-500) }))
    assert.deepEqual(JSON.parse(ui.folderRequests()[0].options.body), { folders: [{ path: selectedPath }], revision: 'r1' })
    assert.equal(ui.workspaceRequests().filter((request) => request.method === 'POST').length, beforeWorkspacePosts)
    assert.match(ui.pageText(), /local-art/)
    assert.match(ui.localStatus(), /已添加本地文件夹/)
  })

  await test('main panel binding entry, loading state and native checkboxes', async (ui) => {
    assert.ok(!ui.isOpen())
    const pending = deferred()
    ui.tab('settings')
    ui.enqueue('GET', pending.promise)
    ui.click(ui.button('勾选 DSH 工作区'))
    assert.ok(ui.isOpen())
    assert.equal(ui.all((node) => node.props.role === 'dialog' || node.props['aria-modal'] === true).length, 0, 'workspace picker is inline, not a modal')
    assert.match(ui.pageText(), /扫描补录仅读取这些工作区的成品目录/)
    assert.equal(ui.status(), '加载工作区…')
    assert.equal(ui.button('加载中…').props.disabled, true)
    assert.equal(ui.click(ui.button('加载中…')), false)
    pending.resolve(response(200, listing()))
    await ui.flush()
    assert.match(ui.status(), /已加载当前绑定/)
    assert.equal(ui.all((node) => node.props.type === 'checkbox').length, 3)
    assert.equal(ui.checkbox('Alpha').props.checked, true)
    assert.equal(ui.checkbox('Beta').props.checked, false)
    assert.equal(ui.checkbox('Dead').props.checked, true)
    assert.equal(ui.checkbox('Dead').props.disabled, true)
    assert.match(ui.pageText(), /目录不存在/)
  })

  await test('checkbox changes, search retains hidden selections, exact removal count', async (ui) => {
    await ui.open()
    ui.change(ui.checkbox('Beta'), { checked: true })
    assert.equal(ui.checkbox('Beta').props.checked, true)
    ui.search('ALPHA')
    assert.equal(ui.all((node) => node.props.type === 'checkbox').length, 1)
    ui.change(ui.checkbox('Alpha'), { checked: false })
    assert.match(ui.pageText(), /预计将从索引移除 4 条/)
    ui.search('')
    assert.equal(ui.checkbox('Beta').props.checked, true, 'hidden newly selected Beta survives search')
    assert.equal(ui.checkbox('Dead').props.checked, true, 'hidden unavailable selection survives search')
    assert.equal(ui.checkbox('Alpha').props.checked, false)
    ui.click(ui.button('清空'))
    assert.match(ui.pageText(), /预计将从索引移除 10 条/)
    assert.equal(ui.checkbox('Dead').props.checked, false, 'clear also unbinds unavailable rows')
    ui.click(ui.button('全选可用'))
    assert.equal(ui.checkbox('Alpha').props.checked, true)
    assert.equal(ui.checkbox('Beta').props.checked, true)
    assert.equal(ui.checkbox('Dead').props.checked, false)
    assert.match(ui.pageText(), /预计将从索引移除 6 条/)
  })

  await test('POST carries revision/IDs; success independently GETs authoritative state then index', async (ui) => {
    await ui.open()
    ui.click(ui.button('清空'))
    ui.change(ui.checkbox('Beta'), { checked: true })
    const start = ui.requests.length
    ui.enqueue('POST', response(200, { ok: true, removed: 10, backupPath: 'backup.json', boundCount: 999, revision: 'post-only' }))
    ui.enqueue('GET', response(200, listing('r2', ['b'])))
    ui.click(ui.button('保存'))
    await ui.flush()
    const sent = ui.requests.slice(start)
    assert.equal(sent.length, 3)
    assert.deepEqual(sent.map((request) => [request.method, request.url.split('?')[0]]), [
      ['POST', WORKSPACES], ['GET', WORKSPACES], ['GET', '/dsh-ziliaoku/index'],
    ])
    assert.equal(sent[0].options.headers['content-type'], 'application/json')
    assert.deepEqual(JSON.parse(sent[0].options.body), { workspaceIds: ['b'], revision: 'r1' })
    assert.equal(sent[1].options.cache, 'no-store')
    assert.equal(ui.status(), '已保存绑定 1 工作区，移除 10 条索引；备份：backup.json')
    assert.equal(ui.checkbox('Beta').props.checked, true)
    assert.equal(ui.checkbox('Alpha').props.checked, false)
    assert.match(ui.pageText(), /预计将从索引移除 0 条/)
  })

  await test('409 submits once, reloads once and uses refreshed revision only on manual retry', async (ui) => {
    await ui.open()
    ui.click(ui.button('清空'))
    const start = ui.requests.length
    ui.enqueue('POST', response(409, { ok: false, error: 'revision changed' }))
    ui.enqueue('GET', response(200, listing('r3', ['a'])))
    ui.click(ui.button('保存'))
    await ui.flush()
    assert.deepEqual(ui.requests.slice(start).map((request) => request.method), ['POST', 'GET'])
    assert.match(ui.status(), /版本已变化，列表已重新加载/)
    assert.equal(ui.checkbox('Alpha').props.checked, true)
    assert.equal(ui.checkbox('Dead').props.checked, false)
    await ui.flush()
    assert.equal(ui.requests.length, start + 2, 'no delayed automatic retry')
    ui.enqueue('POST', response(500, { ok: false, error: 'manual retry stopped' }))
    ui.click(ui.button('保存'))
    await ui.flush()
    assert.deepEqual(JSON.parse(ui.workspaceRequests().at(-1).options.body), { workspaceIds: ['a'], revision: 'r3' })
  })

  await test('HTTP save failures show backend error and HTTP status at the controls', async (ui) => {
    await ui.open()
    for (const [body, expected] of [[{ ok: false, error: 'write failed' }, 'write failed'], [{}, 'HTTP 503']]) {
      const start = ui.workspaceRequests().length
      ui.enqueue('POST', response(503, body))
      ui.click(ui.button('保存'))
      await ui.flush()
      assert.equal(ui.status(), '保存失败：' + expected)
      assert.equal(ui.workspaceRequests().length, start + 1, 'failure does not read back or retry')
      assert.equal(ui.button('保存').props.disabled, false)
    }
  })

  await test('saving disables Cancel/save/checkboxes and Escape/backdrop cannot close', async (ui) => {
    await ui.open()
    const pending = deferred(), start = ui.workspaceRequests().length
    ui.enqueue('POST', pending.promise)
    ui.enqueue('GET', response(200, listing('r2')))
    ui.click(ui.button('保存'))
    assert.equal(ui.status(), '保存中…')
    assert.equal(ui.button('取消').props.disabled, true)
    assert.equal(ui.button('保存中…').props.disabled, true)
    assert.ok(ui.all((node) => node.props.type === 'checkbox').every((node) => node.props.disabled))
    assert.equal(ui.click(ui.button('取消')), false)
    assert.equal(ui.click(ui.button('保存中…')), false)
    ui.escape()
    assert.ok(ui.isOpen(), 'Escape is blocked while saving')
    assert.equal(ui.all((node) => node.props.className === 'zl-bind-panel').length, 0, 'inline picker has no modal backdrop')
    assert.ok(ui.isOpen(), 'picker remains inline while saving')
    assert.equal(ui.workspaceRequests().length, start + 1, 'exactly one pending POST')
    pending.resolve(response(200, { ok: true, removed: 0 }))
    await ui.flush()
    assert.ok(ui.isOpen())
    assert.equal(ui.button('取消').props.disabled, false)
    ui.escape()
    assert.ok(!ui.isOpen(), 'Escape closes again after save settles')
  })

  await test('reopen clears stale rows; HTTP GET failure disables save', async (ui) => {
    await ui.open()
    ui.click(ui.button('取消'))
    const pending = deferred()
    ui.enqueue('GET', pending.promise)
    ui.click(ui.button('勾选 DSH 工作区'))
    assert.equal(ui.all((node) => node.props.type === 'checkbox').length, 0)
    assert.equal(ui.button('加载中…').props.disabled, true)
    pending.resolve(response(503, {}))
    await ui.flush()
    assert.equal(ui.status(), '读取工作区失败：HTTP 503')
    assert.equal(ui.button('保存').props.disabled, true)
    assert.equal(ui.click(ui.button('保存')), false)
    ui.click(ui.button('取消'))
    assert.ok(!ui.isOpen())
    assert.equal(ui.workspaceRequests().filter((request) => request.method === 'POST').length, 0)
  })

  await test('unconfigured bound defaults survive; cancel/Escape never POST', async (ui) => {
    await ui.open(response(200, listing('initial', ['a', 'dead'], false)))
    assert.match(ui.status(), /尚未设置绑定，保存后仅扫描和收录勾选的工作区/)
    assert.equal(ui.checkbox('Alpha').props.checked, true)
    assert.equal(ui.checkbox('Dead').props.checked, true)
    ui.change(ui.checkbox('Alpha'), { checked: false })
    ui.click(ui.button('取消'))
    assert.ok(!ui.isOpen())
    await ui.open()
    assert.equal(ui.checkbox('Alpha').props.checked, true, 'unsaved change discarded on reopening')
    ui.escape()
    assert.ok(!ui.isOpen())
    assert.equal(ui.workspaceRequests().filter((request) => request.method === 'POST').length, 0)
  })

  await test('library tab keeps search and grid; settings tab holds every configurable block', async (ui) => {
    // 默认落在资料库页
    assert.ok(ui.button('重置筛选'))
    assert.ok(ui.button('扫描补录'))
    assert.equal(ui.all((node) => node.props.placeholder && node.props.placeholder.includes('搜标题')).length, 1)
    assert.equal(ui.all((node) => node.props['aria-label'] === '工作区与扫描').length, 0, '资料来源不在资料库页')
    assert.equal(ui.all((node) => node.props['aria-label'] === 'Obsidian 仓库设置').length, 0, 'Obsidian 仓库不在资料库页')
    assert.equal(ui.all((node) => node.props['aria-label'] === '候选规则与正式规则').length, 0, '规则不在资料库页')
    assert.equal(ui.all((node) => node.props['aria-label'] === '维护').length, 0, '维护不在资料库页')
    assert.equal(ui.all((node) => node.type === 'button' && text(node) === '清缩略图缓存').length, 0, '缩略图清理已移出资料库页头部')

    ui.tab('settings')
    assert.equal(ui.all((node) => node.props['aria-label'] === '工作区与扫描').length, 1, '资料来源归入设置页')
    assert.equal(ui.all((node) => node.props['aria-label'] === 'Obsidian 仓库设置').length, 1, 'Obsidian 仓库归入设置页')
    assert.equal(ui.all((node) => node.props['aria-label'] === '候选规则与正式规则').length, 1, '候选规则操作区归入设置页')
    assert.equal(ui.all((node) => node.props['aria-label'] === '维护缓存').length, 1, '缩略图缓存维护归入设置页')
    assert.ok(ui.button('清缩略图缓存'), '缩略图清理在设置页的维护里')
    assert.equal(ui.all((node) => node.props.placeholder && node.props.placeholder.includes('搜标题')).length, 0, '搜索框不在设置页')
    assert.equal(ui.all((node) => node.type === 'button' && text(node) === '重置筛选').length, 0, '资料库操作不在设置页')
    assert.ok(ui.button('扫描补录'), '扫描补录两页都在')
  })

  await test('rapid brand changes cannot let stale response overwrite the latest filter', async (ui) => {
    const pending = []
    const row = (id, brand) => ({
      id, title: brand + '作品', file: brand + '作品.png', ext: '.png', path: 'D:/fixture/' + id + '.png',
      brand, brandSource: 'filename', type: '海报', date: '2026-12-21', size: 10, isDraft: false,
    })
    ui.setIndexResponder((url, options, indexReqCount) => {
      const brand = new URL('http://fixture' + url).searchParams.get('brand') || ''
      // 第一次是组件初始请求：立刻给 chip 计数，后面三次故意延迟。
      if (indexReqCount === 1) return Promise.resolve(response(200, {
        items: [row('z', '住德'), row('s', '世家')],
        brands: { '住德': 1, '世家': 1 }, types: { '海报': 2 }, total: 2, count: 2,
      }))
      return new Promise((resolve) => pending.push({ brand, resolve, options }))
    })
    await ui.flush()
    assert.ok(ui.all((node) => node.type === 'button' && text(node).indexOf('住德') === 0).length, 'brand chips missing: ' + ui.pageText().slice(0, 900) + ' requests=' + ui.requests.map((r) => r.url).join('|'))
    assert.ok(ui.all((node) => node.type === 'button' && text(node).indexOf('世家') === 0).length)

    // 快速改品牌；故意让旧筛选响应最后返回。
    const chips = () => ui.all((node) => node.type === 'button' && node.props.className && node.props.className.indexOf('zl-chip') === 0)
    const brandZ = chips().find((node) => text(node).indexOf('住德') === 0)
    assert.ok(brandZ, 'fixture must expose 住德 chip')
    ui.click(brandZ)
    const resetBrand = chips().find((node) => text(node).indexOf('住德') === 0)
    assert.ok(resetBrand)
    ui.click(resetBrand) // 取消住德
    const brandS = chips().find((node) => text(node).indexOf('世家') === 0)
    assert.ok(brandS, 'fixture must expose 世家 chip')
    ui.click(brandS)
    assert.equal(pending.length, 2)
    assert.deepEqual(pending.map((request) => request.brand), ['', '世家'])
    assert.equal(pending[0].options.signal.aborted, true)
    // 最新请求先返回。
    pending[1].resolve(response(200, { items: [row('s', '世家')], brands: { '世家': 1, '住德': 1 }, types: { '海报': 1 }, total: 2, count: 1 }))
    await ui.flush()
    assert.match(ui.pageText(), /世家作品/)
    // 旧请求迟到：不可覆盖列表或结束最新请求的 loading 状态。
    pending[0].resolve(response(200, { items: [row('a', '爱屿')], brands: { '世家': 1, '住德': 1 }, types: { '海报': 2 }, total: 2, count: 2 }))
    await ui.flush()
    assert.match(ui.pageText(), /世家作品/)
    assert.equal(ui.pageText().includes('住德作品'), false)
    assert.equal(ui.pageText().includes('爱屿作品'), false)
  }, {
    indexItems: [
      { id: 'z', title: '住德作品', file: '住德作品.png', ext: '.png', path: 'D:/fixture/z.png', brand: '住德', type: '海报', date: '2026-12-21' },
      { id: 's', title: '世家作品', file: '世家作品.png', ext: '.png', path: 'D:/fixture/s.png', brand: '世家', type: '海报', date: '2026-12-21' },
    ],
  })

  await test('tab bar is exposed as tabs with aria-selected', async (ui) => {
    const tabs = ui.all((node) => node.props.role === 'tab')
    assert.equal(tabs.length, 2)
    assert.equal(tabs[0].props['aria-selected'], true)
    assert.equal(tabs[1].props['aria-selected'], false)
    ui.tab('settings')
    const after = ui.all((node) => node.props.role === 'tab')
    assert.equal(after[0].props['aria-selected'], false)
    assert.equal(after[1].props['aria-selected'], true)
  })

  await test('switching back and forth keeps each page exclusive', async (ui) => {
    ui.tab('settings')
    assert.equal(ui.all((node) => node.props['aria-label'] === '工作区与扫描').length, 1)
    ui.tab('library')
    assert.equal(ui.all((node) => node.props['aria-label'] === '工作区与扫描').length, 0)
    assert.equal(ui.all((node) => node.props['aria-label'] === 'Obsidian 仓库设置').length, 0)
    assert.ok(ui.button('重置筛选'))
    ui.tab('settings')
    assert.ok(ui.button('一键清空索引'))
    assert.equal(ui.all((node) => node.props.placeholder && node.props.placeholder.includes('搜标题')).length, 0)
  })

  await test('document entry shows type badge and reads text into the drawer', async (ui) => {
    await ui.flush()
    // 文档角标显示类型，不再显示品牌
    const badges = ui.all((node) => node.props.className === 'badge')
    assert.ok(badges.some((node) => text(node) === '海报设计'), '文档角标显示来源工作区')
    assert.ok(badges.some((node) => text(node) === '规则'), '文档次级角标保留文件类型')
    assert.equal(badges.some((node) => text(node) === '其他'), false, '文档不显示虚假的其他品牌角标')
    // 点开卡片 → 抽屉按需读一次正文
    const card = ui.find((node) => typeof node.props.className === 'string'
      && node.props.className.indexOf('zl-card') === 0, 'document card')
    ui.click(card)
    await ui.flush()
    const textReq = ui.requests.filter((r) => r.url.indexOf('/dsh-ziliaoku/text?') === 0)
    assert.equal(textReq.length, 1, '正文只读一次')
    assert.match(decodeURIComponent(textReq[0].url), /path=D:\/vault\/候选规则清单\.md/)
    const pre = ui.all((node) => node.props.className === 'zl-doctext')
    assert.equal(pre.length, 1, '抽屉里出现正文预览')
    assert.match(text(pre[0]), /文案类返工/)
    // 文档没有品牌，不弹「请确认品牌」
    assert.equal(ui.pageText().indexOf('这张图的品牌是推出来的，请确认'), -1)
    // 文档也不进待确认队列
    assert.equal(ui.all((node) => node.props['aria-label'] === '工作区与扫描').length, 0)
  }, {
    indexItems: [{
      id: 'd1', title: '候选规则清单', file: '候选规则清单.md', ext: '.md',
      path: 'D:/vault/候选规则清单.md', brand: '其他', type: '规则',
      workspace: '海报设计',
      date: '2026-12-20', size: 128, isDraft: false,
    }],
    docResponse: { ok: true, kind: 'markdown', text: '# 候选规则\n- 文案类返工', truncated: false },
  })

  await test('settings shows visual setup status without the removed local model module', async (ui) => {
    ui.tab('settings')
    await ui.flush()
    assert.match(ui.pageText(), /识图模型一键配置/)
    assert.match(ui.pageText(), /已可用：OCR 文字识别（PP-OCRv4/)
    assert.match(ui.pageText(), /自动（免费优先）/)
    assert.match(ui.pageText(), /Agent 图片模型（云端计费）/)
    const ocrChip = ui.button('OCR 文字识别')
    assert.ok(ocrChip && ocrChip.props.className.includes(' on') && ocrChip.props['aria-pressed'] === true, 'OCR engine chip is selected')
    assert.doesNotMatch(ui.pageText(), /SmolVLM2|本地识图模型|一键下载/)
    assert.equal(ui.all((node) => node.type === 'button' && text(node).includes('本地模型')).length, 0)
  })

  await test('visual engine can switch freely; paid Agent requires explicit confirmation', async (ui) => {
    ui.tab('settings')
    await ui.flush()
    ui.setConfirm(() => true)
    ui.click(ui.button('自动（免费优先）'))
    await ui.flush()
    const switchReq = ui.requests.filter((r) => r.url === '/api/dsh-ziliaoku/visual-setup'
      && /"action":"visual_engine"/.test(r.options.body))
    assert.equal(switchReq.length, 1, 'engine switch posts preference')
    assert.match(switchReq[0].options.body, /"engine":"auto"/)
    assert.equal(ui.button('自动（免费优先）').props['aria-pressed'], true)
    let warn = ''
    ui.setConfirm((message) => { warn = message; return false })
    ui.click(ui.button('Agent 图片模型（云端计费）'))
    await ui.flush()
    assert.match(warn, /可能产生扣费/)
    assert.equal(ui.button('自动（免费优先）').props['aria-pressed'], true, 'cancelled paid switch leaves free preference')
  })

  await test('image drawer offers opt-in visual candidate and explicit confirmation', async (ui) => {
    await ui.flush()
    ui.setConfirm(() => true)
    const card = ui.find((node) => typeof node.props.className === 'string'
      && node.props.className.indexOf('zl-card') === 0, 'image card')
    ui.click(card)
    await ui.flush()
    const classifyBtn = ui.button('调用视觉模型识别')
    assert.ok(classifyBtn, 'image drawer exposes visual classify button')
    const beforeVisual = ui.requests.filter((r) => r.url === '/api/dsh-ziliaoku/visual-brand').length
    ui.click(classifyBtn)
    await ui.flush()
    const visualReqs = ui.requests.filter((r) => r.url === '/api/dsh-ziliaoku/visual-brand')
    assert.equal(visualReqs.length, beforeVisual + 1, 'classify calls visual route once')
    assert.match(visualReqs[visualReqs.length - 1].options.body, /"action":"classify"/)
    assert.match(ui.pageText(), /住德 \/ 招聘海报 \/ 蓝色 · 91%/, 'candidate shown with category and model confidence')
    assert.match(ui.pageText(), /OCR 文字识别/, 'OCR engine label shown for OCR candidate')
    assert.match(ui.pageText(), /尚未写入品牌|candidate|需你确认/)
    const confirmBtn = ui.button('确认 住德 · 招聘海报')
    assert.ok(confirmBtn, 'candidate has explicit confirm button')
    ui.click(confirmBtn)
    await ui.flush()
    const confirmReq = ui.requests.filter((r) => r.url === '/api/dsh-ziliaoku/visual-brand'
      && /"action":"confirm"/.test(r.options.body))
    assert.equal(confirmReq.length, 1, 'confirm posts explicit action')
    assert.match(confirmReq[0].options.body, /"type":"招聘海报"/, 'explicit confirmation carries the OCR category too')
    assert.match(ui.pageText(), /已人工确认品牌：住德 · 类别：招聘海报/)
  }, {
    indexItems: [{
      id: 'v1', title: '门店图', file: '门店.png', ext: '.png', path: 'D:/vault/门店.png',
      brand: '其他', brandSource: 'none', type: '海报', workspace: '海报设计',
      date: '2026-12-21', size: 128, isDraft: false,
    }],
    visualResponder: (body) => response(200, {
      ok: true, analyzed: 1, candidates: [{
        id: 'v1', title: '门店图', path: 'D:/vault/门店.png', workspace: '海报设计',
        currentBrand: '其他', brandSource: 'none',
        candidate: { brand: '住德', category: '招聘海报', color: '蓝色', confidence: 0.91, reason: 'OCR 命中品牌与类别', engine: 'ocr' },
      }],
    }),
    confirmResponder: () => response(200, { ok: true, changed: 1, candidateRemoved: true }),
  })

  await test('fullscreen viewer uses cached thumbnail by default, original only on explicit click', async (ui) => {
    await ui.flush()
    const card = ui.find((node) => typeof node.props.className === 'string'
      && node.props.className.indexOf('zl-card') === 0, 'image card')
    ui.click(card)
    await ui.flush()
    const preview = ui.find((node) => node.type === 'img'
      && typeof node.props.src === 'string' && node.props.src.includes('/thumb?size=720'), 'drawer preview img')
    assert.match(preview.props.src, /size=720/, 'drawer preview uses 720 thumbnail')
    ui.click(preview)
    await ui.flush()
    const fullImg = ui.find((node) => node.type === 'img'
      && typeof node.props.src === 'string' && node.props.src.includes('/thumb?size=1280'), 'fullscreen img')
    assert.match(fullImg.props.src, /size=1280/, 'fullscreen defaults to cached 1280 thumbnail, not original')
    assert.doesNotMatch(fullImg.props.src, /\/file\?/, 'fullscreen does not load original by default')
    const originBtn = ui.button('看原图')
    assert.ok(originBtn, 'fullscreen exposes explicit view-original button')
    ui.click(originBtn)
    await ui.flush()
    const origImg = ui.find((node) => node.type === 'img'
      && typeof node.props.src === 'string' && node.props.src.includes('/file?'), 'original img')
    assert.ok(origImg, 'explicit click loads original image')
  }, {
    indexItems: [{
      id: 'f1', title: '大海报', file: 'big.png', ext: '.png', path: 'D:/vault/big.png',
      brand: '住德', brandSource: 'manual', brandConfirmed: true, type: '海报', workspace: '海报设计',
      date: '2026-12-22', size: 512, isDraft: false,
    }],
  })

  await test('first screen renders only 12 cards with a load-more sentinel', async (ui) => {
    await ui.flush()
    const cards = ui.all((node) => typeof node.props.className === 'string'
      && node.props.className.indexOf('zl-card') === 0)
    assert.equal(cards.length, 12, 'first screen renders 12 cards, not all 20')
    assert.ok(ui.button('加载更多（还有 8 条）'), 'load-more button shows remaining count')
    const sentinel = ui.find((node) => node.props.className === 'zl-load-sentinel', 'load-more sentinel')
    assert.ok(sentinel, 'auto-load sentinel present')
  }, {
    indexItems: Array.from({ length: 20 }, (_, i) => ({
      id: 'p' + i, title: '海报' + i, file: 'p' + i + '.png', ext: '.png', path: 'D:/vault/p' + i + '.png',
      brand: '爱屿', brandSource: 'path', type: '海报', workspace: '爱屿海报',
      date: '2026-12-2' + (i % 10), size: 100, isDraft: false,
    })),
  })

  console.log(`binding UI isolated tests: ${passed}/${passed} passed`)
  console.log('Isolation: actual lib/client.js; VM React/hooks/DOM/fetch stubs; no host requests or user-data writes')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
