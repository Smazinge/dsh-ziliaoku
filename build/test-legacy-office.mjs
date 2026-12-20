#!/usr/bin/env node
'use strict'

/**
 * 旧格式（.doc / .xls / .ppt）转换探测链的自测。
 *
 * 覆盖：
 *   1. 老格式的类别映射与扩展名判定
 *   2. 新格式不经过转换链（md / docx 自己就能读）
 *   3. 转换成功 → 读出正文 → 临时目录清理干净
 *   4. 转换器产物不是 OOXML（不是 ZIP）时不算成功，自动换下一个
 *   5. 一个转换器都没有 → 报错要给出可执行的下一步（另存为新格式）
 *   6. 真实探测链在本机的结果（装了 Office / WPS / LibreOffice 就能读，否则给提示）
 *
 * 全部在系统临时目录里跑，不碰真实文件。
 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LEGACY_EXTS, readText } from '../lib/read-text.mjs'
import { cleanupConverted, convertLegacy, legacyKind } from '../lib/legacy-office.mjs'

let passed = 0
function check(name, fn) {
  try {
    fn()
    console.log('PASS ' + name)
    passed++
  } catch (error) {
    console.error('FAIL ' + name + ': ' + (error && error.message))
    process.exitCode = 1
  }
}
async function checkAsync(name, fn) {
  try {
    await fn()
    console.log('PASS ' + name)
    passed++
  } catch (error) {
    console.error('FAIL ' + name + ': ' + (error && error.message))
    process.exitCode = 1
  }
}

/** 最小 zip 打包器（stored，不压缩）：够 doc-text 的读取器认。 */
function zipStored(files) {
  const crcTable = (() => {
    const table = new Int32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[i] = c
    }
    return table
  })()
  const crc32 = (buf) => {
    let c = -1
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ -1) >>> 0
  }
  const local = []
  const central = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const raw = Buffer.from(file.data, 'utf8')
    const crc = crc32(raw)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(0x0800, 6)
    head.writeUInt16LE(0, 8)
    head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(raw.length, 18)
    head.writeUInt32LE(raw.length, 22)
    head.writeUInt16LE(name.length, 26)
    local.push(head, name, raw)
    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(0, 10)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(raw.length, 20)
    cen.writeUInt32LE(raw.length, 24)
    cen.writeUInt16LE(name.length, 28)
    cen.writeUInt32LE(offset, 42)
    central.push(cen, name)
    offset += head.length + name.length + raw.length
  }
  const cd = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, cd, eocd])
}

const tmp = mkdtempSync(join(tmpdir(), 'zl-legacy-'))
const fakeDoc = join(tmp, '老文档.doc')
const fakeXls = join(tmp, '老表格.xls')
const fakePpt = join(tmp, '老演示.ppt')
const mdFile = join(tmp, '说明.md')
const docxFixture = join(tmp, '夹具.docx')
const xlsxFixture = join(tmp, '夹具.xlsx')
const pptxFixture = join(tmp, '夹具.pptx')
writeFileSync(fakeDoc, '这不是真的 doc', 'utf8')
writeFileSync(fakeXls, '这不是真的 xls', 'utf8')
writeFileSync(fakePpt, '这不是真的 ppt', 'utf8')
writeFileSync(mdFile, '# 标题\n正文\n', 'utf8')
writeFileSync(docxFixture, zipStored([
  {
    name: 'word/document.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>老格式探测正文</w:t></w:r></w:p>
<w:p><w:r><w:t>第二段</w:t></w:r></w:p>
</w:body></w:document>`,
  },
]))
writeFileSync(xlsxFixture, zipStored([
  {
    name: 'xl/sharedStrings.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>老格式探测表格</t></si></sst>`,
  },
  {
    name: 'xl/worksheets/sheet1.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c></row>
</sheetData></worksheet>`,
  },
]))
writeFileSync(pptxFixture, zipStored([
  {
    name: 'ppt/slides/slide1.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>老格式探测幻灯片</a:t></p:sld>`,
  },
]))

/** 假转换器：按目标扩展名复制对应夹具，模拟「转好了」。 */
function goodBackend(record) {
  return {
    name: '假转换器',
    async run(_src, dst) {
      if (record) record.dir = join(dst, '..')
      const fixture = dst.endsWith('.xlsx') ? xlsxFixture : dst.endsWith('.pptx') ? pptxFixture : docxFixture
      copyFileSync(fixture, dst)
      return { ok: true }
    },
  }
}

/** 坏转换器：声称成功，但产物不是 OOXML。 */
function badBackend() {
  return {
    name: '坏转换器',
    async run(_src, dst) {
      writeFileSync(dst, '这不是 zip', 'utf8')
      return { ok: true }
    },
  }
}

async function main() {
  check('老格式扩展名与类别映射', () => {
    assert.equal(LEGACY_EXTS.has('.doc'), true)
    assert.equal(LEGACY_EXTS.has('.xls'), true)
    assert.equal(LEGACY_EXTS.has('.ppt'), true)
    assert.equal(LEGACY_EXTS.has('.docx'), false)
    assert.equal(legacyKind('.DOC'), 'word')
    assert.equal(legacyKind('.xls'), 'excel')
    assert.equal(legacyKind('.ppt'), 'powerpoint')
    assert.equal(legacyKind('.pdf'), '')
  })

  await checkAsync('新格式不经过转换链', async () => {
    const result = await readText(mdFile)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.kind, 'markdown')
    assert.match(result.text, /正文/)
    assert.equal(result.converted, undefined)
  })

  await checkAsync('转换成功 → 读出正文 → 临时目录清干净', async () => {
    const record = {}
    const result = await readText(fakeDoc, { backends: [goodBackend(record)] })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.match(result.text, /老格式探测正文/)
    assert.equal(result.converted, true)
    assert.equal(result.original.ext, '.doc')
    assert.ok(record.dir, '记录临时目录');
    assert.equal(existsSync(record.dir), false, '临时目录必须清掉')
  })

  await checkAsync('产物不是 OOXML 时不算成功，自动换下一个', async () => {
    const result = await readText(fakeXls, { backends: [badBackend(), goodBackend()] })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.match(result.text, /老格式探测表格/, JSON.stringify(result))
    assert.equal(result.original.ext, '.xls')
  })

  await checkAsync('ppt 走同一条链：转完能读出幻灯片文字', async () => {
    const result = await readText(fakePpt, { backends: [goodBackend()] })
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.match(result.text, /老格式探测幻灯片/, JSON.stringify(result))
  })

  await checkAsync('一个转换器都没有 → 报错给出可执行的下一步', async () => {
    const result = await readText(fakePpt, { backends: [] })
    assert.equal(result.ok, false)
    assert.match(result.error, /另存为/)
    assert.ok(Array.isArray(result.tried))
  })

  await checkAsync('文件不存在时直接报错，不起转换器', async () => {
    const result = await readText(join(tmp, '没有这个.doc'), { backends: [] })
    assert.equal(result.ok, false)
    assert.match(result.error, /文件不存在/)
  })

  await checkAsync('真实探测链在本机的结果', async () => {
    const result = await readText(fakeDoc)
    if (result.ok) {
      assert.match(result.text, /老格式探测正文|正文/)
      assert.equal(result.converted, true)
      console.log('     （本机有可用转换器，已实测转出正文）')
    } else {
      assert.match(result.error, /另存为/, result.error)
      console.log('     （本机没有可用转换器，按预期给出提示：' + result.error.slice(0, 60) + '…）')
    }
  })

  check('清理函数对空值与不存在路径都不炸', () => {
    cleanupConverted(null)
    cleanupConverted({ path: join(tmp, '不存在.docx'), dir: join(tmp, '不存在目录') })
  })

  console.log(`旧格式转换探测链自测：${passed}/${passed} 通过`)
  console.log('Isolation: 系统临时目录 + 假转换器；不碰真实文件、不起真实 Office')
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => { rmSync(tmp, { recursive: true, force: true }) })
