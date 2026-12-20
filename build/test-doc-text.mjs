/**
 * 文档正文抽取自测（隔离：全程用临时目录，不碰真实资料库文件）。
 * 跑法：cd H:/DSH/space/资料库插件/bundle && node build/test-doc-text.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { DOC_EXTS, docKind, isDocExt, readDocText } from '../lib/doc-text.mjs'

let passed = 0
let failed = 0
function test(name, fn) {
  try {
    fn()
    passed++
    console.log(`PASS ${name}`)
  } catch (error) {
    failed++
    console.error(`FAIL ${name}: ${error && error.message}`)
    process.exitCode = 1
  }
}

/* ------------------------------------------------------------------ *
 * 最小 ZIP 打包器（测试侧自备，用来造 .docx/.xlsx/.pptx 夹具）
 * ------------------------------------------------------------------ */

let CRC_TABLE = null
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c
  }
  CRC_TABLE = table
  return table
}

function crc32(buf) {
  const table = crcTable()
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}

/**
 * 把若干条目打成 zip：local header + 中央目录 + EOCD。
 * 通用标志位 bit 11 置位，表示文件名是 UTF-8。
 */
function zip(files) {
  const local = []
  const central = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8')
    const deflated = zlib.deflateRawSync(raw)
    const crc = crc32(raw)

    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6)
    head.writeUInt16LE(8, 8)
    head.writeUInt16LE(0, 10)
    head.writeUInt16LE(0x21, 12)
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(deflated.length, 18)
    head.writeUInt32LE(raw.length, 22)
    head.writeUInt16LE(name.length, 26)
    head.writeUInt16LE(0, 28)
    local.push(head, name, deflated)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(8, 10)
    cen.writeUInt16LE(0, 12)
    cen.writeUInt16LE(0x21, 14)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(deflated.length, 20)
    cen.writeUInt32LE(raw.length, 24)
    cen.writeUInt16LE(name.length, 28)
    cen.writeUInt16LE(0, 30)
    cen.writeUInt16LE(0, 32)
    cen.writeUInt16LE(0, 34)
    cen.writeUInt16LE(0, 36)
    cen.writeUInt32LE(0, 38)
    cen.writeUInt32LE(offset, 42)
    central.push(cen, name)

    offset += head.length + name.length + deflated.length
  }
  const cd = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...local, cd, eocd])
}

/* ------------------------------------------------------------------ *
 * 夹具
 * ------------------------------------------------------------------ */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-doctext-'))

const mdFile = path.join(tmp, '说明.md')
fs.writeFileSync(mdFile, '# 标题\n\n正文里有 **粗体**。\n', 'utf8')

const txtFile = path.join(tmp, '备注.txt')
fs.writeFileSync(txtFile, '第一行  \r\n第二行\r\n', 'utf8')

const docxFile = path.join(tmp, '演示.docx')
fs.writeFileSync(docxFile, zip([
  {
    name: 'word/document.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>第一段</w:t></w:r></w:p>
<w:p><w:r><w:t>带制表</w:t><w:tab/><w:t>列</w:t></w:r></w:p>
<w:p><w:r><w:t>换行</w:t><w:br/><w:t>后面</w:t></w:r></w:p>
<w:p><w:r><w:t>A &amp; B &lt;x&gt; &quot;q&quot; &apos;s&apos; &#65; &#x42;</w:t></w:r></w:p>
</w:body></w:document>`,
  },
]))

const xlsxFile = path.join(tmp, '表格.xlsx')
fs.writeFileSync(xlsxFile, zip([
  {
    name: 'xl/sharedStrings.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2"><si><t>姓名</t></si><si><t>住德</t></si></sst>`,
  },
  // sheet2 故意排在 sheet1 前面：读取必须按编号升序，而不是压缩包里的先后
  {
    name: 'xl/worksheets/sheet2.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>第二表</t></is></c></row></sheetData></worksheet>`,
  },
  {
    name: 'xl/worksheets/sheet1.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
<row r="2"><c r="A2"><v>42</v></c><c r="B2" t="inlineStr"><is><t>内联</t></is></c></row>
<row r="3"><c r="A3"><v></v></c><c r="B3"><v>7</v></c></row>
<row r="4"></row>
</sheetData></worksheet>`,
  },
]))

const pptxFile = path.join(tmp, '演示.pptx')
fs.writeFileSync(pptxFile, zip([
  {
    name: 'ppt/slides/slide2.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第二页</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  },
  {
    name: 'ppt/slides/slide1.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>标题一</a:t></a:r></a:p><a:p><a:r><a:t>要点甲</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  },
]))

const psdFile = path.join(tmp, '图.psd')
fs.writeFileSync(psdFile, 'PSD', 'utf8')

const brokenFile = path.join(tmp, '坏文件.docx')
fs.writeFileSync(brokenFile, Buffer.from('这不是一个 zip 文件', 'utf8'))

const longFile = path.join(tmp, '长文.md')
fs.writeFileSync(longFile, 'x'.repeat(500), 'utf8')

/* ------------------------------------------------------------------ *
 * 断言
 * ------------------------------------------------------------------ */

console.log('文档正文抽取自测')

test('扩展名判定与类别映射', () => {
  assert.equal(isDocExt('.MD'), true)
  assert.equal(isDocExt('.docx'), true)
  assert.equal(isDocExt('txt'), true)
  assert.equal(isDocExt('.psd'), false)
  assert.equal(docKind('.docx'), 'docx')
  assert.equal(docKind('.md'), 'markdown')
  assert.equal(docKind('.txt'), 'text')
  assert.equal(docKind('.xlsx'), 'xlsx')
  assert.equal(docKind('.pptx'), 'pptx')
  assert.equal(docKind('.psd'), '')
  assert.equal(DOC_EXTS.size, 5)
})

test('md 直读正文并报告字节数', () => {
  const r = readDocText(mdFile)
  assert.equal(r.ok, true)
  assert.equal(r.kind, 'markdown')
  assert.match(r.text, /# 标题/)
  assert.match(r.text, /正文里有/)
  assert.equal(r.truncated, false)
  assert.equal(r.chars, r.text.length)
  assert.equal(r.bytes, fs.statSync(mdFile).size)
})

test('txt 直读正文并清掉行尾空白', () => {
  const r = readDocText(txtFile)
  assert.equal(r.ok, true)
  assert.equal(r.kind, 'text')
  assert.equal(r.text, '第一行\n第二行')
})

test('docx 按段落分行，制表符与换行符照原样保留', () => {
  const r = readDocText(docxFile)
  assert.equal(r.ok, true)
  assert.equal(r.kind, 'docx')
  assert.equal(r.text, '第一段\n带制表\t列\n换行\n后面\nA & B <x> "q" \'s\' A B')
})

test('xlsx 单元格用制表符分隔，共享字符串按索引取值', () => {
  const r = readDocText(xlsxFile)
  assert.equal(r.ok, true)
  assert.equal(r.kind, 'xlsx')
  assert.equal(r.text, '姓名\t住德\n42\t内联\n7\n\n第二表')
})

test('pptx 多页之间空一行分隔', () => {
  const r = readDocText(pptxFile)
  assert.equal(r.ok, true)
  assert.equal(r.kind, 'pptx')
  assert.equal(r.text, '标题一\n要点甲\n\n第二页')
})

test('文件不存在时报中文原因', () => {
  const r = readDocText(path.join(tmp, '没有这个.md'))
  assert.equal(r.ok, false)
  assert.equal(r.error, `文件不存在：${path.join(tmp, '没有这个.md')}`)
})

test('扩展名不支持时报中文原因', () => {
  const r = readDocText(psdFile)
  assert.equal(r.ok, false)
  assert.equal(r.error, '不支持的文件类型：.psd')
})

test('坏压缩包返回失败而不是抛异常', () => {
  const r = readDocText(brokenFile)
  assert.equal(r.ok, false)
  assert.match(r.error, /压缩包/)
})

test('超出字符上限时截断并标记 truncated', () => {
  const r = readDocText(longFile, { maxChars: 10 })
  assert.equal(r.ok, true)
  assert.equal(r.truncated, true)
  assert.equal(r.chars, 10)
  assert.equal(r.text.length, 10)
})

test('超出字节上限时只读头部并标记 truncated', () => {
  const r = readDocText(longFile, { maxBytes: 20 })
  assert.equal(r.ok, true)
  assert.equal(r.truncated, true)
  assert.equal(r.chars, 20)
})

test('没超上限时不标 truncated', () => {
  const r = readDocText(mdFile, { maxChars: 1000, maxBytes: 1000 })
  assert.equal(r.ok, true)
  assert.equal(r.truncated, false)
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(failed ? `\n${passed} 项通过，${failed} 项失败` : `\n全部通过：${passed} 项断言`)
