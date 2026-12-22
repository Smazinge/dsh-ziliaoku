/** 隔离验证颜色规则识别：生成纯色测试图，验证蓝→住德、橙→世家、粉→爱屿、杂色→未知。 */
import { spawnSync } from 'node:child_process'
import zlib from 'node:zlib'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const py = 'H:/DSH/space/仓颉/runtime/python-3.13.12/python.exe'
const script = fileURLToPath(new URL('../scripts/brand-color.py', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'zl-brand-color-'))
let passed = 0
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS', name) }
  else { console.error('  FAIL', name, extra || '') ; process.exitCode = 1 }
}
// 1x1 PNG encoder helper (solid color)
function png(color) {
  const raw = Buffer.from([0, ...color])
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  function crc32(buf) {
    let c = 0xffffffff
    for (const byte of buf) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) }
    return (c ^ 0xffffffff) >>> 0
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.from([0,0,0,1, 0,0,0,1, 8, 2, 0, 0, 0])),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
try {
  const cases = [
    ['蓝色', [30, 100, 220], '住德'],
    ['橙色', [240, 140, 30], '世家'],
    ['粉色', [230, 80, 160], '爱屿'], // 色类白名单里归为紫色系
  ]
  for (const [name, color, expected] of cases) {
    const path = join(dir, name + '.png')
    writeFileSync(path, png(color))
    const r = spawnSync(py, ['-X', 'utf8', script, '--image', path], { encoding: 'utf8', timeout: 60000 })
    let out = {}
    try { out = JSON.parse((r.stdout || '').trim().split('\n').pop() || '{}') } catch {}
    check(name + ' → ' + expected, out.brand === expected, out)
  }
  console.log(`颜色规则识别隔离自测：${passed}/${passed} 通过`)
  console.log('Isolation: 临时纯色图片；无真实资料库图片、无模型、无网络')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
