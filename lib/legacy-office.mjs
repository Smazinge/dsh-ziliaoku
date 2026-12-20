/**
 * 老版本 Office 二进制格式（.doc / .xls / .ppt）的转换与正文读取。
 *
 * 为什么要转换：docx/xlsx/pptx 是标准 OOXML（ZIP + XML），lib/doc-text.mjs 自己就能解；
 * 而 .doc/.xls/.ppt 是二进制老格式，正文藏在私有结构里，只能借外部程序转成新格式再读。
 *
 * 转换器探测链（谁的机器上有什么就用什么，全都失败才报错）：
 *   1. Microsoft Office COM（Word / Excel / PowerPoint.Application）
 *   2. WPS COM（KWPS / KET / KWPP.Application）
 *   3. LibreOffice headless（soffice --convert-to）
 *   4. 都没有 → 明确报错，让人另存为新格式
 *
 * 约束：
 *   1. 不引 npm 依赖：COM 走 PowerShell，LibreOffice 走命令行，都是系统自带。
 *   2. 转换产物一律落在临时目录，读完立刻删，不留残留。
 *   3. 每次转换都验产物：必须是 ZIP（OOXML 特征 'PK'）且非空，否则换下一个转换器。
 *   4. 失败只返回 { ok:false, error }，绝不抛异常 —— 调用方是面板读正文的路径。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { tmpdir } from 'node:os'

/** 老格式扩展名。 */
export const LEGACY_EXTS = new Set(['.doc', '.xls', '.ppt'])

/** 源扩展名 → 转换目标（应用种类、目标扩展名、SaveAs 格式码）。 */
const TARGETS = {
  '.doc': { kind: 'word', target: '.docx', fmt: 16 },
  '.xls': { kind: 'excel', target: '.xlsx', fmt: 51 },
  '.ppt': { kind: 'powerpoint', target: '.pptx', fmt: 24 },
}

/** 老格式 → 新格式的类别名（对外报错误用）。 */
export function legacyKind(ext) {
  const target = TARGETS[String(ext || '').toLowerCase()]
  return target ? target.kind : ''
}

/* ------------------------------------------------------------------ *
 * COM（Microsoft Office / WPS）
 * ------------------------------------------------------------------ */

/**
 * COM 脚本：按应用种类依次尝试多个 ProgID，第一个成功的即退出。
 *
 * ProgID 顺序是有讲究的：先官方 Office，再 WPS。两者接口基本一致
 *（Documents/Workbooks/Presentations + SaveAs），SaveAs 格式码沿用 Word/Excel 的常量。
 * AutomationSecurity=3 表示强制禁用宏，打开外来文档时不跑宏。
 */
const COM_SCRIPT = `
$ErrorActionPreference = 'Stop'
# 管道里的输出编码：PowerShell 默认按控制台代码页写，父进程按 UTF-8 解，
# 不显式指定就会读出乱码甚至空串。
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$src = $env:ZL_SRC
$dst = $env:ZL_DST
$fmt = [int]$env:ZL_FMT
$kind = $env:ZL_KIND
$progIds = switch ($kind) {
  'word'       { @('Word.Application', 'KWPS.Application') }
  'excel'      { @('Excel.Application', 'KET.Application') }
  'powerpoint' { @('PowerPoint.Application', 'KWPP.Application') }
  default      { @() }
}
$errors = @()
foreach ($id in $progIds) {
  $app = $null
  $doc = $null
  try {
    $app = New-Object -ComObject $id
    try { $app.Visible = $false } catch {}
    try { $app.DisplayAlerts = 0 } catch {}
    try { $app.AutomationSecurity = 3 } catch {}
    switch ($kind) {
      'word' {
        $doc = $app.Documents.Open($src, $false, $true)
        try { $doc.SaveAs2($dst, $fmt) } catch { $doc.SaveAs($dst, $fmt) }
        $doc.Close(0)
      }
      'excel' {
        $doc = $app.Workbooks.Open($src, 0, $true)
        $doc.SaveAs($dst, $fmt)
        $doc.Close($false)
      }
      'powerpoint' {
        $doc = $app.Presentations.Open($src, $true, $false, $false)
        $doc.SaveAs($dst, $fmt)
        $doc.Close()
      }
    }
    $doc = $null
    Write-Output "OK $id"
    exit 0
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $msg + ' / ' + $_.Exception.InnerException.Message }
    $errors += ("{0}: {1}" -f $id, ($msg -replace '[\r\n]+', ' '))
    try { if ($doc) { $doc.Close(0) } } catch {}
  } finally {
    try { if ($app) { $app.Quit(0) } } catch {}
    try { if ($app) { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) } } catch {}
  }
}
Write-Output ("FAILED " + ($errors -join ' | '))
exit 1
`

/** 跑一段 PowerShell 脚本（走 -EncodedCommand，避免引号与执行策略的坑）。 */
function runPowerShell(script, env, timeoutMs = 90000) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    let child
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        env: { ...process.env, ...env },
      })
    } catch (error) {
      resolve({ ok: false, error: String(error && error.message) })
      return
    }
    let out = ''
    let err = ''
    const timer = setTimeout(() => { try { child.kill() } catch (_e) {} }, timeoutMs)
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8') })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, error: String(error && error.message) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, out: out.trim(), err: err.trim() })
    })
  })
}

/* ------------------------------------------------------------------ *
 * LibreOffice
 * ------------------------------------------------------------------ */

/** 找 soffice：先逐个看 PATH 里的目录，再看常见安装位置。 */
export function findSoffice() {
  const dirs = String(process.env.PATH || '').split(';').map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, 'soffice.exe')
    if (existsSync(candidate)) return candidate
  }
  for (const candidate of ['C:/Program Files/LibreOffice/program/soffice.exe', 'C:/Program Files (x86)/LibreOffice/program/soffice.exe']) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/* ------------------------------------------------------------------ *
 * 产物校验
 * ------------------------------------------------------------------ */

/** OOXML 一定是 ZIP（'PK' 开头）；不是就不是转换成功。 */
function isOoxml(file) {
  try {
    const head = readFileSync(file).subarray(0, 2).toString('latin1')
    return head === 'PK'
  } catch (_error) {
    return false
  }
}

/**
 * 收拾错误文案。
 *
 * PowerShell 把 COM 异常吐回来时会带一整段 CLIXML（<Objs …> / #< CLIXML …>），
 * 直接拼给人看是一堆 XML 噪声；这里剥掉、压成一行、截断。
 */
function cleanMessage(text) {
  const flat = String(text || '')
    .replace(/^FAILED\s+/, '')
    .replace(/<Objs[\s\S]*?<\/Objs>/g, ' ')
    .replace(/#<\s*CLIXML/gi, ' ')
    .replace(/>#/g, ' ')
    .replace(/At line:\d+ char:\d+/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return flat.length > 220 ? flat.slice(0, 220) + '…' : flat
}

/* ------------------------------------------------------------------ *
 * 转换器
 * ------------------------------------------------------------------ */

/** Microsoft Office / WPS 的 COM 转换器。 */
async function comBackend(src, dst, spec) {
  const result = await runPowerShell(COM_SCRIPT, {
    ZL_SRC: src,
    ZL_DST: dst,
    ZL_FMT: String(spec.fmt),
    ZL_KIND: spec.kind,
  })
  // 脚本自己把失败原因写在 stdout（每个 ProgID 一条），stderr 只有 PowerShell 的
  // 进度流噪声，所以先看 stdout，空了才退到 stderr。
  if (!result.ok) return { ok: false, error: cleanMessage(result.out || result.err || 'COM 转换失败') }
  return { ok: true }
}

/** LibreOffice headless 转换器：产物名跟源文件同名，之后改名成目标名。 */
async function libreofficeBackend(src, dst, spec) {
  const soffice = findSoffice()
  if (!soffice) return { ok: false, error: '没找到 LibreOffice' }
  const outDir = join(dst, '..', 'lo-out')
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(soffice, ['--headless', '--norestore', '--convert-to', spec.target.slice(1), '--outdir', outDir, src], {
        windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, error: String(error && error.message) })
      return
    }
    let out = ''
    let err = ''
    const timer = setTimeout(() => { try { child.kill() } catch (_e) {} }, 90000)
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8') })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, error: String(error && error.message) })
    })
    child.on('close', () => {
      clearTimeout(timer)
      const produced = join(outDir, basename(src, extname(src)) + spec.target)
      if (!existsSync(produced)) {
        resolve({ ok: false, error: cleanMessage(err || out || 'LibreOffice 没产出文件') })
        return
      }
      try { renameSync(produced, dst) } catch (error) {
        resolve({ ok: false, error: cleanMessage(error && error.message) })
        return
      }
      resolve({ ok: true })
    })
  })
}

/** 默认探测链：Office COM → WPS COM（同一个脚本里试）→ LibreOffice。 */
const DEFAULT_BACKENDS = [
  { name: 'Office/WPS COM', run: comBackend },
  { name: 'LibreOffice', run: libreofficeBackend },
]

/**
 * 把老格式转成新格式，返回转换产物的路径。
 *
 * 返回 { ok:true, path } 或 { ok:false, error }，error 里带每个转换器的失败原因。
 * 产物放在临时目录，调用方读完要自己清（cleanupConverted）。
 */
export async function convertLegacy(absPath, options = {}) {
  const src = String(absPath || '')
  const spec = TARGETS[extname(src).toLowerCase()]
  if (!spec) return { ok: false, error: '不支持的文件类型：' + extname(src) }
  if (!existsSync(src)) return { ok: false, error: '文件不存在：' + src }

  const dir = mkdtempSync(join(tmpdir(), 'zl-legacy-'))
  const dst = join(dir, 'converted' + spec.target)
  const backends = Array.isArray(options.backends) ? options.backends : DEFAULT_BACKENDS
  const tried = []
  for (const backend of backends) {
    const name = backend.name || '转换器'
    let result
    try {
      result = await backend.run(src, dst, spec)
    } catch (error) {
      result = { ok: false, error: String(error && error.message) }
    }
    if (result && result.ok && existsSync(dst) && isOoxml(dst)) {
      return { ok: true, path: dst, dir, backend: name }
    }
    tried.push(name + '：' + String((result && result.error) || '没产出可用文件'))
  }
  rmSync(dir, { recursive: true, force: true })
  return {
    ok: false,
    error: '本机没有可用的旧格式转换器（试过 ' + tried.join('；') + '）。请把文件另存为 .docx / .xlsx / .pptx 再入库。',
    tried,
  }
}

/** 清掉转换产物与临时目录。 */
export function cleanupConverted(converted) {
  if (!converted) return
  try { rmSync(converted.path, { force: true }) } catch (_e) {}
  try { rmSync(converted.dir, { recursive: true, force: true }) } catch (_e) {}
}
