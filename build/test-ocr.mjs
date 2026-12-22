/** OCR 引擎隔离验证：合成中文海报文字 → PP-OCRv4 → 品牌/类别候选。不读取真实资料库。 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'zl-ocr-test-'))
let passed = 0
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS', name) }
  else { console.error('  FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 500)); process.exitCode = 1 }
}

try {
  const py = join(homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe')
  const bundledRuntimeDir = fileURLToPath(new URL('../runtime/ocr-runtime', import.meta.url))
  const runtimeDir = existsSync(join(bundledRuntimeDir, 'rapidocr_onnxruntime'))
    ? bundledRuntimeDir
    : join(homedir(), '.dsh', 'ziliaoku', 'ocr-runtime')
  const modelDir = join(homedir(), '.dsh', 'ziliaoku', 'models', 'rapidocr-ppocrv4')
  const script = fileURLToPath(new URL('../scripts/ocr-brand.py', import.meta.url))
  const ready = existsSync(py) && existsSync(join(runtimeDir, 'rapidocr_onnxruntime'))
  if (!ready) {
    console.log('SKIP OCR runtime not installed in this test profile')
  } else {
    const cases = [
      ['住德地产 招聘', '住德', '招聘海报'],
      ['世家房产 加盟', '世家', '加盟海报'],
      ['爱屿婚恋 活动', '爱屿', '活动海报'],
    ]
    for (const [text, brand, category] of cases) {
      const image = join(root, `${brand}.png`)
      const make = spawnSync(py, ['-X', 'utf8', '-c', [
        'import sys',
        'from PIL import Image, ImageDraw, ImageFont',
        'out, text = sys.argv[1], sys.argv[2]',
        'im = Image.new("RGB", (900, 260), "white")',
        'font = ImageFont.truetype(r"C:\\Windows\\Fonts\\msyh.ttc", 96)',
        'ImageDraw.Draw(im).text((40, 70), text, fill="black", font=font)',
        'im.save(out)',
      ].join('\n'), image, text], { encoding: 'utf8', timeout: 30000 })
      if (make.status !== 0) { check(`${brand} fixture image created`, false, make.stderr); continue }
      const run = spawnSync(py, ['-X', 'utf8', script, '--image', image, '--runtime', runtimeDir, '--model-dir', modelDir], { encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024 })
      let out = {}
      try { out = JSON.parse((run.stdout || '').trim().split('\n').filter(Boolean).pop() || '{}') } catch {}
      check(`${brand} / ${category}: OCR brand matches`, out.brand === brand, out)
      check(`${brand} / ${category}: OCR category matches`, out.category === category, out)
      check(`${brand} / ${category}: has explainable text reason`, /OCR 命中/.test(out.reason || '') && typeof out.confidence === 'number' && out.confidence <= 0.95, out)
    }
  }
  console.log(`OCR 文字识别隔离自测：${passed}/${passed + (process.exitCode ? 1 : 0)} 通过`)
  console.log('Isolation: 临时合成文字图片；优先用插件内置 OCR 运行时；不读取真实资料库索引；无可用运行时会显式 SKIP')
} finally {
  rmSync(root, { recursive: true, force: true })
}
