/**
 * 资料库正文读取的统一入口。
 *
 * 两条路：
 *   - 新格式（md / txt / docx / xlsx / pptx）：lib/doc-text.mjs 自己解 ZIP + XML，不依赖任何外部程序
 *   - 老格式（doc / xls / ppt）：先经 lib/legacy-office.mjs 的转换器探测链转成新格式，再按新格式读
 *
 * 对外只暴露一个 async 的 readText：老格式要起子进程，所以整体是异步的。
 */
import { extname } from 'node:path'
import { readDocText } from './doc-text.mjs'
import { LEGACY_EXTS, cleanupConverted, convertLegacy } from './legacy-office.mjs'

export { LEGACY_EXTS }

/**
 * 读一份文件的正文。
 *
 * 返回 { ok:true, kind, text, truncated, chars, bytes }，
 * 老格式额外带 converted:true 与 original:{ path, ext }，方便界面说明「这是转换后读的」。
 * 失败返回 { ok:false, error }。
 */
export async function readText(absPath, options = {}) {
  const ext = extname(String(absPath || '')).toLowerCase()
  if (!LEGACY_EXTS.has(ext)) return readDocText(absPath, options)
  const converted = await convertLegacy(absPath, options)
  if (!converted.ok) return { ok: false, error: converted.error, tried: converted.tried || [] }
  try {
    const result = readDocText(converted.path, options)
    if (!result.ok) return result
    return {
      ...result,
      converted: true,
      original: { path: String(absPath), ext },
      backend: converted.backend,
    }
  } finally {
    cleanupConverted(converted)
  }
}
