/** Offline host regression. No production index or production workspace is read or written. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

/** Share the isolated fixture with the two specialist regressions, without running this suite. */
export async function createFixtureHarness(label) {
  const temp = mkdtempSync(join(tmpdir(), `ziliao-${label}-`))
  const root = join(temp, 'data')
  const space = join(temp, 'space')
  const disposers = []
  try {
    mkdirSync(root, { recursive: true })
    mkdirSync(space, { recursive: true })
    // The production module resolves its data root and workspace root from the
    // environment first (env → workspace registry → legacy fallback). Point both
    // at the disposable fixture, so the source implementation stays untouched.
    const previousHome = process.env.DSH_ZILIAOKU_HOME
    const previousSpace = process.env.DSH_ZILIAOKU_SPACE
    process.env.DSH_ZILIAOKU_HOME = root.replaceAll('\\', '/')
    process.env.DSH_ZILIAOKU_SPACE = space.replaceAll('\\', '/')
    let source = readFileSync(new URL('../lib/index.mjs', import.meta.url), 'utf8')
    const replaceOnce = (from, to) => {
      assert.equal(source.split(from).length - 1, 1, `fixture relocation anchor: ${from}`)
      source = source.replace(from, to)
    }
    // Every filesystem function used by either copied business module is guarded:
    // any attempt to access a path outside this fixture throws before touching it.
    const fsNames = ['existsSync', 'mkdirSync', 'mkdtempSync', 'readFileSync', 'renameSync', 'rmSync', 'statSync', 'writeFileSync', 'writeSync', 'copyFileSync', 'createReadStream', 'readdirSync', 'unlinkSync', 'realpathSync', 'openSync', 'readSync', 'closeSync']
    const guardedFs = [
      "import * as fs from 'node:fs'",
      "import { resolve, relative, isAbsolute } from 'node:path'",
      `const root = ${JSON.stringify(temp)}`,
      'export let accesses = 0',
      'export let denied = 0',
      "function guard(path) { const rel = relative(resolve(root), resolve(path)); if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\\\') || isAbsolute(rel)) { denied++; throw new Error('FORBIDDEN non-fixture filesystem access: ' + path) }; accesses++ }",
      ...fsNames.map((name) => `export function ${name}(...args) { if (typeof args[0] === 'string') guard(args[0]); ${['renameSync', 'copyFileSync'].includes(name) ? 'guard(args[1]);' : ''} return fs.${name}(...args) }`),
    ].join('\n')
    writeFileSync(join(temp, 'guarded-fs.mjs'), guardedFs)
    assert.equal(source.split("from 'node:fs'").length - 1, 2, 'index fs import count')
    source = source.replaceAll("from 'node:fs'", "from './guarded-fs.mjs'")
    let bindings = readFileSync(new URL('../lib/workspace-bindings.mjs', import.meta.url), 'utf8')
    assert.equal(bindings.split("from 'node:fs'").length - 1, 1, 'bindings fs import count')
    bindings = bindings.replace("from 'node:fs'", "from './guarded-fs.mjs'")
    writeFileSync(join(temp, 'workspace-bindings.mjs'), bindings)
    let knowledge = readFileSync(new URL('../lib/knowledge.mjs', import.meta.url), 'utf8')
    knowledge = knowledge.replace("from 'node:fs'", "from './guarded-fs.mjs'")
    writeFileSync(join(temp, 'knowledge.mjs'), knowledge)
    let docText = readFileSync(new URL('../lib/doc-text.mjs', import.meta.url), 'utf8')
    docText = docText.replace("from 'node:fs'", "from './guarded-fs.mjs'")
    writeFileSync(join(temp, 'doc-text.mjs'), docText)
    // 文档读取入口与旧格式转换器：index.mjs 依赖它们，缺一个就加载不起来
    let readText = readFileSync(new URL('../lib/read-text.mjs', import.meta.url), 'utf8')
    writeFileSync(join(temp, 'read-text.mjs'), readText)
    let legacyOffice = readFileSync(new URL('../lib/legacy-office.mjs', import.meta.url), 'utf8')
    legacyOffice = legacyOffice.replace("from 'node:fs'", "from './guarded-fs.mjs'")
    writeFileSync(join(temp, 'legacy-office.mjs'), legacyOffice)
    const modulePath = join(temp, 'index.mjs')
    writeFileSync(modulePath, source)
    const m = await import(pathToFileURL(modulePath).href)
    const guardState = await import(pathToFileURL(join(temp, 'guarded-fs.mjs')).href)
    let registry = []
    let legacyHandler
    let auth = 'owner'
    const services = { llm: null, attachments: null, agentDefaultModel: null }
    const rejection = () => auth === 'missing' ? 401 : null
    const connection = {
      fetch: { register(route) { handler = route.fetch; routeMethods = [...route.methods]; return () => Promise.resolve() } },
      requestRejection: () => rejection(),
      admit: () => rejection() ? { rejection: rejection() } : { peer: { principal: { kind: auth } } },
    }
    const fetchRoutes = new Map()
    Object.assign(services, {
      workspaceRegistry: { list: () => registry },
      connection: { ...connection, fetch: { register(route) { fetchRoutes.set(route.path, route); return () => Promise.resolve() } } },
      webServer: { register(opts) { legacyHandler = opts.handler; return () => {} } },
    })
    const ctx = {
      ...services,
      get: (name) => services[name],
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
      inject(names, fn) { if (names.every((name) => services[name])) return fn(ctx) },
    }
    let checks = 0
    const check = (name, ok, extra) => {
      assert.ok(ok, `${name}${extra === undefined ? '' : ': ' + JSON.stringify(extra)}`)
      checks++
      console.log('  PASS', name)
    }
    function workspace(id, title) {
      const path = join(space, id)
      mkdirSync(join(path, '成品'), { recursive: true })
      registry.push({ id, title, path })
      return path
    }
    function file(path) {
      mkdirSync(dirname(path), { recursive: true })
      // A valid 1x1 PNG; the suites do not call Python/image-generation scripts.
      writeFileSync(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'))
      return path.replaceAll('\\', '/')
    }
    async function call(route, method = 'GET', body) {
      const prefix = route === '/index-clear' ? '/api/dsh-ziliaoku/index-clear' : route.startsWith('/folders') ? '/api/dsh-ziliaoku/folders' : '/api/dsh-ziliaoku/workspaces'
      const registered = fetchRoutes.get(prefix)
      assert.ok(registered, 'authenticated exact Fetch handler registered: ' + prefix)
      const url = 'http://dsh.local' + (prefix.startsWith('/api/') ? prefix : '/api' + prefix)
      const headers = new Headers()
      if (body !== undefined) headers.set('content-type', 'application/json')
      const request = new Request(url, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) })
      if (!registered.methods.includes(method)) return { status: 404, json: { error: 'not found' } }
      const rejectionStatus = rejection()
      if (rejectionStatus) return { status: rejectionStatus, json: { error: 'unauthorized' } }
      if (auth !== 'owner') return { status: 403, json: { error: 'forbidden' } }
      try {
        if (route === '/workspaces' || route === '/folders' || route === '/index-clear') {
          const response = await registered.fetch(request)
          const text = await response.text()
          return { status: response.status, json: text ? JSON.parse(text) : null }
        }
        // Existing prefix routes continue to use the legacy Node request bridge.
        const req = new EventEmitter()
        Object.assign(req, { url: '/dsh-ziliaoku' + route, method, headers: {}, socket: { remoteAddress: '127.0.0.1' } })
        const res = new PassThrough()
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.writeHead = (status, responseHeaders = {}) => { res.statusCode = status; res.headers = responseHeaders; return res }
        const done = new Promise((resolveDone, rejectDone) => { res.on('end', resolveDone); res.on('error', rejectDone) })
        const pending = legacyHandler(req, res)
        queueMicrotask(() => { if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))); req.emit('end') })
        await pending; await done
        const text = Buffer.concat(chunks).toString('utf8')
        return { status: res.statusCode, json: text ? JSON.parse(text) : null }
      } catch (error) {
        return { status: 500, json: { error: String(error && error.message || error) } }
      }
    }
    async function callApi(path, body = {}) {
      const registered = fetchRoutes.get(path)
      assert.ok(registered, 'authenticated fetch route registered: ' + path)
      const req = new Request('http://dsh.local' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const res = await registered.fetch(req)
      const text = await res.text()
      return { status: res.status, json: text ? JSON.parse(text) : null }
    }
    return {
      m, root, space, check, workspace, file, call, callApi,
      index: join(root, 'index.json'),
      setRegistry: (value) => { registry = value },
      setAuth: (value) => { auth = value },
      setService: (name, value) => { services[name] = value },
      apply: () => m.apply(ctx),
      summary: () => { check('zero non-fixture filesystem attempts', guardState.denied === 0, { denied: guardState.denied }); console.log(`ISOLATION ${guardState.accesses} filesystem operations confined to OS temp; denied=${guardState.denied}`); console.log(`RESULT ${label}: ${checks} assertions passed`) },
      close() {
        try {
          for (const dispose of disposers.reverse()) dispose()
        } finally {
          rmSync(temp, { recursive: true, force: true })
          if (previousHome === undefined) delete process.env.DSH_ZILIAOKU_HOME
          else process.env.DSH_ZILIAOKU_HOME = previousHome
          if (previousSpace === undefined) delete process.env.DSH_ZILIAOKU_SPACE
          else process.env.DSH_ZILIAOKU_SPACE = previousSpace
          console.log(`CLEANUP temporary fixture removed; filesystem guard denied=${guardState.denied}; production index untouched`)
          assert.equal(guardState.denied, 0, 'no non-fixture filesystem attempts, including failed runs')
        }
      },
    }
  } catch (error) { rmSync(temp, { recursive: true, force: true }); throw error }
}

async function runSelftest() {
  const h = await createFixtureHarness('selftest')
  const { m, check } = h
  try {
    console.log('=== Empty index and host readiness ===')
    check('empty index returns []', m.query(new URLSearchParams()).items.length === 0)
    const early = m.scan({})
    check('scan before apply safely rejects', early.ok === false && /宿主工作区服务尚未就绪/.test(early.error), early)
    check('readiness failure creates no index', !existsSync(h.index))
    h.apply()
    check('fake empty workspaceRegistry scans safely', m.scan({}).ok === true)

    console.log('=== Fixture scan, idempotency and filters ===')
    const ws = h.workspace('fixture-a', '爱屿活动海报')
    const final = h.file(join(ws, '成品', '爱屿-活动-定稿-2026-12-11.png'))
    h.file(join(ws, '成品', '爱屿-活动-过程稿-2026-12-10.jpg'))
    h.file(join(ws, '成品', '_预览', '爱屿-逐帧.png'))
    h.file(join(ws, '成品', '爱屿-设计.psd'))
    const scan = m.scan({})
    check('fixture scan adds exactly two images', scan.ok === true && scan.added === 2, scan)
    const scan2 = m.scan({})
    check('second scan adds zero and preserves total', scan2.added === 0 && scan2.total === 2, scan2)
    const all = m.query(new URLSearchParams({ drafts: '1' }))
    check('raw fixture index equals visible image total', JSON.parse(readFileSync(h.index)).items.length === all.total && all.total === 2)
    check('all dates normalized', all.items.every((it) => /^\d{4}-\d{2}-\d{2}$/.test(it.date)))
    check('default query hides draft', m.query(new URLSearchParams()).items.length === 1 && all.drafts === 1)
    check('brand filter works', m.query(new URLSearchParams({ brand: '住德' })).items.length === 0)
    check('type filter works', m.query(new URLSearchParams({ type: '活动海报', drafts: '1' })).items.length === 2)
    check('search finds fixture', m.query(new URLSearchParams({ q: '活动' })).items.length === 1)
    check('date range filters draft', m.query(new URLSearchParams({ from: '2026-12-11', drafts: '1' })).items.length === 1)
    check('dates sorted descending', all.items[0].date >= all.items[1].date)

    console.log('=== Archive and remove use fixture only ===')
    const update = m.archive({ path: final, note: 'offline regression', tags: ['fixture'], isDraft: false })
    check('archive updates without duplication', update.ok && update.action === 'updated' && update.total === 2, update)
    check('archive retains note and tags', update.item.note === 'offline regression' && update.item.tags.includes('fixture'))
    check('missing archive path rejects', m.archive({}).ok === false)
    check('nonexistent archive file rejects', m.archive({ path: join(ws, 'absent.png') }).ok === false)
    check('explicit draft override works', m.archive({ path: final, isDraft: true }).item.isDraft === true)
    check('explicit final override works', m.archive({ path: final, isDraft: false }).item.isDraft === false)
    const removed = m.remove([update.item.id])
    check('remove only drops fixture record', removed.ok && removed.removed === 1 && existsSync(final), removed)
    check('removed record disappears', !m.query(new URLSearchParams({ drafts: '1' })).items.some((it) => it.id === update.item.id))
    console.log('SKIP production-workspace scan and visual algorithm: offline fixtures only; no production data access')
    h.summary()
  } finally { h.close() }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runSelftest()
}
