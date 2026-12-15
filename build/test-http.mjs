/**
 * HTTP 层自测：用假 ctx 捕获 webServer.register 的 handler，
 * 再用假 req/res 打真实路由，验证「重启后会不会 404 / 读不出图」。
 */
import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { apply } from '../lib/index.mjs'

let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ✅', name) }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)) }
}

/* ---------- 捕获 handler ---------- */
let handler = null
const fakeCtx = {
  get: () => undefined,
  inject(services, fn) {
    if (services.indexOf('webServer') === -1) return
    fn({
      effect: (f) => { f() },
      get: () => undefined,
      webServer: {
        register(opts) {
          handler = opts.handler
          return () => {}
        },
      },
    })
  },
}
apply(fakeCtx)
check('handler 已注册', typeof handler === 'function')

/* ---------- 假 req/res ---------- */
function makeReq(url, method = 'GET', body = '') {
  const req = new EventEmitter()
  req.url = url
  req.method = method
  process.nextTick(() => {
    if (body !== '') req.emit('data', Buffer.from(body, 'utf8'))
    req.emit('end')
  })
  return req
}

function makeRes() {
  const res = new PassThrough()
  res.statusCode = null
  res.headers = {}
  res.body = Buffer.alloc(0)
  res.on('data', (c) => { res.body = Buffer.concat([res.body, c]) })
  const done = new Promise((r) => res.on('end', r))
  res.writeHead = (status, headers) => {
    res.statusCode = status
    res.headers = headers || {}
    return res
  }
  res.end = (chunk) => {
    if (chunk) res.write(chunk)
    PassThrough.prototype.end.call(res)
    return res
  }
  return { res, done }
}

async function call(url, method = 'GET', body = '') {
  const { res, done } = makeRes()
  await handler(makeReq(url, method, body), res)
  await done
  const text = res.body.toString('utf8')
  let json = null
  try { json = JSON.parse(text) } catch (_e) {}
  return { status: res.statusCode, headers: res.headers, json, text, bytes: res.body.length }
}

/* ---------- 用例 ---------- */
const INDEX = 'H:/DSH/space/资料库/index.json'
let backup = null
if (existsSync(INDEX)) backup = readFileSync(INDEX, 'utf8')

console.log('\n=== 1. GET /index ===')
let r = await call('/dsh-ziliaoku/index')
check('状态 200', r.status === 200, r.status)
check('返回 ok', r.json && r.json.ok === true)
check('有 items 数组', r.json && Array.isArray(r.json.items))
check('有品牌统计', r.json && r.json.brands && typeof r.json.brands === 'object')
check('有类型统计', r.json && r.json.types && typeof r.json.types === 'object')
const first = r.json.items[0]

console.log('\n=== 2. GET /index 带筛选 ===')
r = await call('/dsh-ziliaoku/index?brand=' + encodeURIComponent('住德'))
check('品牌筛选 200', r.status === 200)
check('筛选结果全为住德', r.json.items.every((i) => i.brand === '住德'))
r = await call('/dsh-ziliaoku/index?q=' + encodeURIComponent('海报'))
check('搜索生效', r.status === 200 && r.json.items.length > 0, r.json && r.json.count)

console.log('\n=== 3. GET /file 出图 ===')
r = await call('/dsh-ziliaoku/file?path=' + encodeURIComponent(first.path))
check('出图 200', r.status === 200, r.status)
check('content-type 是图片', /^image\//.test(r.headers['content-type'] || ''), r.headers['content-type'])
check('有实际字节', r.bytes > 0, r.bytes)

console.log('\n=== 4. /file 安全校验 ===')
r = await call('/dsh-ziliaoku/file?path=' + encodeURIComponent('C:/Windows/System32/drivers/etc/hosts'))
check('越权路径 403', r.status === 403, r.status)
r = await call('/dsh-ziliaoku/file?path=')
check('缺 path 400', r.status === 400, r.status)
r = await call('/dsh-ziliaoku/file?path=' + encodeURIComponent('H:/DSH/space/不存在的图.png'))
check('不存在 404', r.status === 404, r.status)

console.log('\n=== 5. POST /archive ===')
r = await call('/dsh-ziliaoku/archive', 'POST', JSON.stringify({ path: first.path, note: 'HTTP自测' }))
check('登记 200', r.status === 200, r.status)
check('返回 ok', r.json && r.json.ok === true, r.json)
check('备注写入', r.json && r.json.item && r.json.item.note === 'HTTP自测')

console.log('\n=== 6. POST /archive 错误输入 ===')
r = await call('/dsh-ziliaoku/archive', 'POST', JSON.stringify({ path: 'H:/不存在的.png' }))
check('不存在路径返回 ok:false', r.json && r.json.ok === false)
r = await call('/dsh-ziliaoku/archive', 'POST', '{坏json')
check('坏 JSON 400', r.status === 400, r.status)

console.log('\n=== 7. POST /scan ===')
r = await call('/dsh-ziliaoku/scan', 'POST', '{}')
check('扫描 200', r.status === 200, r.status)
check('扫描 ok', r.json && r.json.ok === true, r.json && r.json.error)

console.log('\n=== 8. POST /remove ===')
r = await call('/dsh-ziliaoku/remove', 'POST', JSON.stringify({ ids: ['nonexistent-id'] }))
check('移除不存在 id 不报错', r.status === 200 && r.json && r.json.ok === true)

console.log('\n=== 9. 未知路径 / 方法 ===')
r = await call('/dsh-ziliaoku/nope')
check('未知路径 404', r.status === 404, r.status)
r = await call('/dsh-ziliaoku/index', 'PUT')
check('不支持方法 405', r.status === 405, r.status)
r = await call('/dsh-ziliaoku/index', 'POST', '{}')
check('POST /index 405', r.status === 405, r.status)

console.log('\n=== 10. GET /thumb 缩略图 ===')
const img = r.json ? null : null
const firstImg = (await call('/dsh-ziliaoku/index')).json.items.find((i) => /\.(png|jpe?g)$/i.test(i.ext))
check('找到可预览图', !!firstImg, firstImg && firstImg.file)
if (firstImg) {
  r = await call('/dsh-ziliaoku/thumb?path=' + encodeURIComponent(firstImg.path))
  check('缩略图 200', r.status === 200, r.status)
  check('是 jpeg', r.headers['content-type'] === 'image/jpeg', r.headers['content-type'])
  check('有字节', r.bytes > 0, r.bytes)
  check('比原图小', r.bytes < 200 * 1024, r.bytes)
  r = await call('/dsh-ziliaoku/thumb?path=' + encodeURIComponent('C:/Windows/System32/drivers/etc/hosts'))
  check('越权路径 403', r.status === 403, r.status)
  r = await call('/dsh-ziliaoku/thumb')
  check('缺 path 400', r.status === 400, r.status)
  r = await call('/dsh-ziliaoku/thumb', 'POST', '{}')
  check('POST /thumb 405', r.status === 405, r.status)
}

console.log('\n=== 11. GET /trash 回收站 ===')
r = await call('/dsh-ziliaoku/trash')
check('回收站 200', r.status === 200, r.status)
check('返回 batches', r.json && Array.isArray(r.json.batches))
r = await call('/dsh-ziliaoku/trash', 'POST', '{}')
check('POST /trash 405', r.status === 405, r.status)

console.log('\n=== 12. POST /purge 删除过程稿 ===')
r = await call('/dsh-ziliaoku/purge', 'POST', JSON.stringify({ ids: [] }))
check('空 ids 被拒', r.status === 200 && r.json && r.json.ok === false, r.json)
const finalId = (await call('/dsh-ziliaoku/index')).json.items[0].id
r = await call('/dsh-ziliaoku/purge', 'POST', JSON.stringify({ ids: [finalId] }))
check('删终版被拒', r.json && r.json.ok === false, r.json && r.json.error)
r = await call('/dsh-ziliaoku/purge', 'GET')
check('GET /purge 405', r.status === 405, r.status)

console.log('\n=== 结果 ===')
console.log(`  通过 ${pass}，失败 ${fail}`)

if (backup !== null) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(INDEX, backup, 'utf8')
  console.log('  已恢复测试前索引')
}
process.exit(fail === 0 ? 0 : 1)
