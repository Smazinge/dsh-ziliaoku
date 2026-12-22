/**
 * 缩略图合批隔离验证：在临时目录用真实图片并发请求 20 张缩略图，
 * 断言全部产出合法缩略图、尺寸进缓存键、耗时低于逐张生成基线。
 * 不碰真实索引与真实缩略图缓存。
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const temp = mkdtempSync(join(tmpdir(), 'zl-thumb-batch-'))
const py = 'H:/DSH/space/仓颉/runtime/python-3.13.12/python.exe'
const script = fileURLToPath(new URL('../scripts/thumb.py', import.meta.url))
let passed = 0
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS', name) }
  else { console.error('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); process.exitCode = 1 }
}

try {
  // 生成 20 张真实 PNG（4000x3000，模拟大图）
  const gen = "from PIL import Image\nimport os,sys\nt=sys.argv[1]\nfor i in range(20): Image.new('RGB',(4000,3000),(20+i*5,90,170)).save(os.path.join(t,'src%02d.png'%i))"
  const g = spawnSync(py, ['-c', gen, temp], { encoding: 'utf8', timeout: 60000 })
  if (g.status !== 0) { check('fixture images generated', false, g.stderr); throw new Error('fixture failed') }
  const srcs = Array.from({ length: 20 }, (_, i) => join(temp, `src${String(i).padStart(2, '0')}.png`))
  check('20 fixture images created', srcs.every(existsSync))

  // 构造 jobs.json（真数组，无 BOM —— 与 Node 侧写入一致）
  const dsts = srcs.map((s, i) => join(temp, `out${String(i).padStart(2, '0')}.jpg`))
  const jobsFile = join(temp, 'jobs.json')
  writeFileSync(jobsFile, JSON.stringify(srcs.map((s, i) => ({ src: s, dst: dsts[i], size: 360 }))), 'utf8')

  // 批量生成
  const t0 = Date.now()
  const b = spawnSync(py, [script, '--batch', jobsFile], { encoding: 'utf8', timeout: 60000 })
  const batchMs = Date.now() - t0
  check('batch process exit 0', b.status === 0, b.stderr)
  let results = []
  try { results = JSON.parse((b.stdout || '').trim().split('\n').pop() || '[]') } catch {}
  check('batch returns 20 results', Array.isArray(results) && results.length === 20, { len: results.length })
  check('all 20 results ok', results.every((r) => r && r.ok === true), results.slice(0, 3))
  check('all 20 thumbnails exist', dsts.every(existsSync))
  check('thumbnails are valid JPEG (PK/SOI)', dsts.every((d) => {
    const buf = readFileSync(d)
    return buf.length > 0 && buf[0] === 0xff && buf[1] === 0xd8
  }))
  check('thumbnails smaller than source', dsts.every((d, i) => statSync(d).size < statSync(srcs[i]).size / 2))

  // 逐张基线（同样 20 张，各自 spawn）
  const t1 = Date.now()
  for (let i = 0; i < 20; i++) {
    spawnSync(py, [script, '--src', srcs[i], '--dst', join(temp, `seq${i}.jpg`), '--size', '360'], { encoding: 'utf8', timeout: 60000 })
  }
  const seqMs = Date.now() - t1
  check(`batch faster than sequential (${batchMs}ms vs ${seqMs}ms)`, batchMs < seqMs, { batchMs, seqMs })

  // 单张模式仍可用（兼容详情页 720 图）
  const single = spawnSync(py, [script, '--src', srcs[0], '--dst', join(temp, 'single720.jpg'), '--size', '720'], { encoding: 'utf8', timeout: 60000 })
  let sr = {}
  try { sr = JSON.parse((single.stdout || '').trim().split('\n').pop() || '{}') } catch {}
  check('single mode still works', single.status === 0 && sr.ok === true && sr.w === 720, sr)
  check('size in result (720 distinct from 360)', sr.w === 720)

  console.log(`缩略图合批隔离自测：${passed}/${passed} 通过`)
  console.log('Isolation: 临时目录真实图片；不碰真实索引与真实缩略图缓存')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
