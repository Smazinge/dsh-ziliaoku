/**
 * 文档正文抽取（宿主侧）。
 *
 * 资料库原来只索引图片，现在要能读文档类文件：
 *   .md / .txt   UTF-8 直读
 *   .docx        取 word/document.xml，按 <w:p> 分行
 *   .xlsx        取 xl/sharedStrings.xml + xl/worksheets/sheetN.xml
 *   .pptx        取 ppt/slides/slideN.xml
 *
 * 约束：
 *   1. 只用 Node 内置模块 —— Node 没有内置 zip，所以这里手写了一个最小 ZIP 读取器，
 *      不引第三方包，插件零新增依赖。
 *   2. 任何失败都返回 { ok:false, error }，绝不抛异常：调用方是索引扫描，
 *      一个坏文件不该让整轮扫描中断。
 *   3. 文本节点里的 XML 实体必须还原，否则正文里的 & 和 < 会变成实体字面量。
 */
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { inflateRawSync } from 'node:zlib'

/** 支持抽取正文的扩展名（小写，带点）。 */
export const DOC_EXTS = new Set(['.md', '.txt', '.docx', '.xlsx', '.pptx'])

/** 扩展名 → 文档类别。 */
const KIND_BY_EXT = new Map([
  ['.md', 'markdown'],
  ['.txt', 'text'],
  ['.docx', 'docx'],
  ['.xlsx', 'xlsx'],
  ['.pptx', 'pptx'],
])

const DEFAULT_MAX_CHARS = 20000
const DEFAULT_MAX_BYTES = 4194304

/** 扩展名归一：允许不带点，大小写不敏感。 */
function normalizeExt(ext) {
  let value = String(ext ?? '').trim().toLowerCase()
  if (value && !value.startsWith('.')) value = `.${value}`
  return value
}

/** 是否是本模块支持的文档扩展名。 */
export function isDocExt(ext) {
  return DOC_EXTS.has(normalizeExt(ext))
}

/** 扩展名 → 类别；不支持时返回空串。 */
export function docKind(ext) {
  return KIND_BY_EXT.get(normalizeExt(ext)) || ''
}

/* ------------------------------------------------------------------ *
 * XML 实体与文本整理
 * ------------------------------------------------------------------ */

/**
 * 还原 XML 实体。
 * 单次替换而不是逐个 replace，否则 &amp;lt; 会被二次解码成 <，与原意不符。
 */
function decodeEntities(text) {
  const value = String(text ?? '')
  if (!value.includes('&')) return value
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    const code = entity[1] === 'x'
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10)
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match
    try { return String.fromCodePoint(code) } catch { return match }
  })
}

/**
 * 取出片段里所有 <t> 文本（富文本 run 会拆成多个 <t>，要拼回一整条）。
 */
function collectText(fragment) {
  const re = /<t(?:\s[^>]*?)?\/>|<t(?:\s[^>]*?)?>([\s\S]*?)<\/t>/g
  let out = ''
  let match
  while ((match = re.exec(fragment))) {
    if (match[1] !== undefined) out += decodeEntities(match[1])
  }
  return out
}

/**
 * 输出前的清理：
 *   1. 行尾空白去掉（保留行首缩进，Markdown 代码块靠它）
 *   2. 连续 3 行以上空行压成 2 行
 *   3. 首尾各去掉一行空白
 */
function tidy(text) {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u3000]+$/g, ''))

  const squeezed = []
  let blank = 0
  for (const line of lines) {
    if (line === '') {
      blank++
      if (blank <= 2) squeezed.push(line)
    } else {
      blank = 0
      squeezed.push(line)
    }
  }
  if (squeezed.length && squeezed[0] === '') squeezed.shift()
  if (squeezed.length && squeezed[squeezed.length - 1] === '') squeezed.pop()
  return squeezed.join('\n')
}

/* ------------------------------------------------------------------ *
 * 最小 ZIP 读取器
 * ------------------------------------------------------------------ */

const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50
const LOC_SIG = 0x04034b50

/** 从文件尾部向前找 EOCD 签名。 */
function findEocd(buf) {
  const floor = Math.max(0, buf.length - 22 - 0xffff)
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

/** 条目名解码：通用标志位 bit 11 置位才是 UTF-8，否则按 latin1 读。 */
function decodeZipName(bytes, flags) {
  const utf8 = (flags & 0x0800) !== 0
  return bytes.toString(utf8 ? 'utf8' : 'latin1')
}

/**
 * 解析中央目录，返回 Map<条目名, 条目>。
 * 只取需要的字段；ZIP64 明确不支持（报错而不是猜偏移）。
 */
function parseZip(buf) {
  const eocd = findEocd(buf)
  if (eocd < 0) throw new Error('压缩包解析失败：找不到中央目录结束记录')
  const total = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('暂不支持 ZIP64 格式的压缩包')
  }
  const entries = new Map()
  let cursor = cdOffset
  for (let i = 0; i < total; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CEN_SIG) {
      throw new Error('压缩包解析失败：中央目录条目损坏')
    }
    const flags = buf.readUInt16LE(cursor + 8)
    const method = buf.readUInt16LE(cursor + 10)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const size = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = decodeZipName(buf.subarray(cursor + 46, cursor + 46 + nameLen), flags)
    entries.set(name, { method, compressedSize, size, localOffset })
    cursor += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/**
 * 读出一个条目的内容：按 local header 定位数据起点，方法 0 直取，方法 8 解压。
 */
function readZipEntry(buf, entry) {
  const offset = entry.localOffset
  if (offset + 30 > buf.length || buf.readUInt32LE(offset) !== LOC_SIG) {
    throw new Error('压缩包解析失败：条目头损坏')
  }
  const nameLen = buf.readUInt16LE(offset + 26)
  const extraLen = buf.readUInt16LE(offset + 28)
  const start = offset + 30 + nameLen + extraLen
  const end = start + entry.compressedSize
  if (end > buf.length) throw new Error('压缩包解析失败：条目数据不完整')
  const data = buf.subarray(start, end)
  if (entry.method === 0) return data
  if (entry.method === 8) {
    try {
      return inflateRawSync(data)
    } catch (error) {
      const reason = error && error.message ? error.message : String(error)
      throw new Error(`压缩包条目解压失败：${reason}`)
    }
  }
  throw new Error(`压缩包使用了不支持的压缩方式：${entry.method}`)
}

/** 取必需部件，缺失即报错（不留空文本糊弄过去）。 */
function requireEntry(buf, entries, name) {
  const entry = entries.get(name)
  if (!entry) throw new Error(`压缩包内缺少部件：${name}`)
  return readZipEntry(buf, entry)
}

/* ------------------------------------------------------------------ *
 * 各格式的正文抽取
 * ------------------------------------------------------------------ */

/** docx：按 <w:p> 分行，<w:t> 是正文，<w:tab> 记 \t，<w:br>/<w:cr> 记 \n。 */
function extractDocx(buf, entries) {
  const xml = requireEntry(buf, entries, 'word/document.xml').toString('utf8')
  const re = /<w:p(?:\s[^>]*?)?\/>|<w:p(?:\s[^>]*?)?>([\s\S]*?)<\/w:p>/g
  const token = /<w:t(?:\s[^>]*?)?\/>|<w:t(?:\s[^>]*?)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*?)?\/>|<w:br(?:\s[^>]*?)?\/>|<w:cr(?:\s[^>]*?)?\/>/g
  const paragraphs = []
  let paragraph
  while ((paragraph = re.exec(xml))) {
    const inner = paragraph[1] === undefined ? '' : paragraph[1]
    let line = ''
    let hit
    while ((hit = token.exec(inner))) {
      const mark = hit[0]
      // 顺序要紧：<w:tab/> 也以 <w:t 开头，先判 tab 再判文本，否则制表符会被当成文本标签丢掉
      if (mark.startsWith('<w:tab')) {
        line += '\t'
      } else if (mark.startsWith('<w:t')) {
        if (hit[1] !== undefined) line += decodeEntities(hit[1])
      } else {
        line += '\n'
      }
    }
    paragraphs.push(line)
  }
  return paragraphs.join('\n')
}

/** 读共享字符串表：一条 <si> 一个字符串。 */
function readSharedStrings(buf, entries) {
  const entry = entries.get('xl/sharedStrings.xml')
  if (!entry) return []
  const xml = readZipEntry(buf, entry).toString('utf8')
  const re = /<si(?:\s[^>]*?)?\/>|<si(?:\s[^>]*?)?>([\s\S]*?)<\/si>/g
  const list = []
  let hit
  while ((hit = re.exec(xml))) {
    list.push(hit[1] === undefined ? '' : collectText(hit[1]))
  }
  return list
}

/** 取标签上的某个属性值。 */
function attr(tag, name) {
  const match = String(tag).match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))
  return match ? match[1] : ''
}

/**
 * 取一个单元格的文本：
 *   t="s"          → 共享字符串表的下标
 *   t="inlineStr"  → <is> 里直接写文本
 *   其它/无 t      → <v> 的原始文本（数字、布尔、公式结果等）
 *   <v> 为空       → 跳过该格
 */
function readCell(inner, tag, shared) {
  const type = attr(tag, 't')
  if (type === 'inlineStr') {
    const is = inner.match(/<is(?:\s[^>]*?)?\/>|<is(?:\s[^>]*?)?>([\s\S]*?)<\/is>/)
    if (!is || is[1] === undefined) return ''
    return collectText(is[1])
  }
  const value = inner.match(/<v(?:\s[^>]*?)?\/>|<v(?:\s[^>]*?)?>([\s\S]*?)<\/v>/)
  if (!value || value[1] === undefined) return ''
  const raw = decodeEntities(value[1]).trim()
  if (raw === '') return ''
  if (type === 's') {
    const index = Number.parseInt(raw, 10)
    if (!Number.isFinite(index)) return ''
    return shared[index] === undefined ? '' : shared[index]
  }
  return raw
}

/** xlsx：逐 sheet 逐行，单元格用 \t 连，行与行之间用 \n 连，空行丢掉。 */
function extractXlsx(buf, entries) {
  const shared = readSharedStrings(buf, entries)
  const sheets = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => sheetIndex(a) - sheetIndex(b))

  const blocks = []
  for (const name of sheets) {
    const xml = readZipEntry(buf, entries.get(name)).toString('utf8')
    const rows = /<row(?:\s[^>]*?)?\/>|<row(?:\s[^>]*?)?>([\s\S]*?)<\/row>/g
    const cellRe = /<c(?:\s[^>]*?)?\/>|<c(?:\s[^>]*?)?>([\s\S]*?)<\/c>/g
    const lines = []
    let row
    while ((row = rows.exec(xml))) {
      const inner = row[1] === undefined ? '' : row[1]
      const cells = []
      let cell
      cellRe.lastIndex = 0
      while ((cell = cellRe.exec(inner))) {
        const text = readCell(cell[1] === undefined ? '' : cell[1], cell[0], shared)
        if (text !== '') cells.push(text)
      }
      const line = cells.join('\t')
      if (line !== '') lines.push(line)
    }
    if (lines.length) blocks.push(lines.join('\n'))
  }
  // sheet 之间空一行，避免上一张表的最后一行和下一张表的第一行连成一条
  return blocks.join('\n\n')
}

/** 从 xl/worksheets/sheetN.xml 里取 N，用于排序。 */
function sheetIndex(name) {
  const match = name.match(/sheet(\d+)\.xml$/)
  return match ? Number.parseInt(match[1], 10) : 0
}

/** 从 ppt/slides/slideN.xml 里取 N，用于排序。 */
function slideIndex(name) {
  const match = name.match(/slide(\d+)\.xml$/)
  return match ? Number.parseInt(match[1], 10) : 0
}

/** pptx：每页的 <a:t> 用 \n 连，页与页之间用 \n\n 分开。 */
function extractPptx(buf, entries) {
  const slides = [...entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => slideIndex(a) - slideIndex(b))

  const blocks = []
  for (const name of slides) {
    const xml = readZipEntry(buf, entries.get(name)).toString('utf8')
    const re = /<a:t(?:\s[^>]*?)?\/>|<a:t(?:\s[^>]*?)?>([\s\S]*?)<\/a:t>/g
    const texts = []
    let hit
    while ((hit = re.exec(xml))) {
      if (hit[1] !== undefined) texts.push(decodeEntities(hit[1]))
    }
    if (texts.length) blocks.push(texts.join('\n'))
  }
  return blocks.join('\n\n')
}

/* ------------------------------------------------------------------ *
 * 对外接口
 * ------------------------------------------------------------------ */

/** 取正整数参数，非法时回落到默认值。 */
function positiveInt(value, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.floor(num)
}

/** 只读文件头部若干字节（大文本文件不全量进内存）。 */
function readHead(target, maxBytes) {
  const fd = openSync(target, 'r')
  try {
    const buf = Buffer.alloc(maxBytes)
    let filled = 0
    while (filled < maxBytes) {
      const read = readSync(fd, buf, filled, maxBytes - filled, filled)
      if (read <= 0) break
      filled += read
    }
    return buf.subarray(0, filled)
  } finally {
    closeSync(fd)
  }
}

/** 收口：清空白 → 按 maxChars 截断 → 组装返回值。 */
function finish(kind, rawText, truncated, bytes, maxChars) {
  let text = tidy(rawText)
  if (text.length > maxChars) {
    text = text.slice(0, maxChars)
    truncated = true
  }
  return { ok: true, kind, text, truncated, chars: text.length, bytes }
}

/**
 * 抽取文档正文。
 *
 * @param {string} absPath 文件绝对路径
 * @param {object} options maxChars 默认 20000，maxBytes 默认 4MB
 * @returns {{ok:true,kind:string,text:string,truncated:boolean,chars:number,bytes:number}
 *          |{ok:false,error:string}}
 */
export function readDocText(absPath, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const maxChars = positiveInt(opts.maxChars, DEFAULT_MAX_CHARS)
  const maxBytes = positiveInt(opts.maxBytes, DEFAULT_MAX_BYTES)

  const target = String(absPath || '')
  const ext = extname(target).toLowerCase()
  const kind = docKind(ext)
  if (!kind) {
    return { ok: false, error: `不支持的文件类型：${ext || '（无扩展名）'}` }
  }

  let bytes = 0
  try {
    const stat = statSync(target)
    if (!stat.isFile()) return { ok: false, error: `文件不存在：${target}` }
    bytes = stat.size
  } catch {
    return { ok: false, error: `文件不存在：${target}` }
  }

  try {
    if (kind === 'markdown' || kind === 'text') {
      // 纯文本按 UTF-8 读；超过字节上限只取头部，标记为截断。
      const truncated = bytes > maxBytes
      const buf = truncated ? readHead(target, maxBytes) : readFileSync(target)
      let text = buf.toString('utf8')
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
      return finish(kind, text, truncated, bytes, maxChars)
    }

    // OOXML 是 zip，必须整体读进来才能按偏移取部件，所以同样受 maxBytes 约束。
    if (bytes > maxBytes) {
      return { ok: false, error: `文件过大：${target}（超过 ${maxBytes} 字节上限，未抽取正文）` }
    }
    const buf = readFileSync(target)
    const entries = parseZip(buf)
    let text = ''
    if (kind === 'docx') text = extractDocx(buf, entries)
    else if (kind === 'xlsx') text = extractXlsx(buf, entries)
    else text = extractPptx(buf, entries)
    return finish(kind, text, false, bytes, maxChars)
  } catch (error) {
    const reason = error && error.message ? error.message : String(error)
    return { ok: false, error: reason.startsWith('压缩包') ? reason : `读取失败：${reason}` }
  }
}
