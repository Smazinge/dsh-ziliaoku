/**
 * README 更新：把文档改到与 2026-12-11 的代码一致。
 * 用法：node build/patch-readme-2026-12-11.mjs [--dry]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const P = resolve(HERE, '..', 'README.md')
const dry = process.argv.includes('--dry')

let text = readFileSync(P, 'utf8')
const before = text
const ids = []
function rep(id, o, n) {
  const c = text.split(o).length - 1
  if (c !== 1) throw new Error(`[${id}] 命中 ${c} 次`)
  text = text.replace(o, n)
  ids.push(id)
}

rep('panel-thumb',
  '- **卡片网格**：缩略图直接读原图（`/dsh-ziliao/file`），左上角标品牌，下方显示日期与类型',
  '- **卡片网格**：缩略图走 `/dsh-ziliao/thumb`（长边 360，走缓存），左上角标品牌，下方显示日期与类型\n- **详情图**：走 `/thumb?size=720`，点图才加载原图（`/dsh-ziliao/file`）')

rep('http-table',
  `| GET | \`/dsh-ziliao/file?path=\` | 原图直出（限 \`H:/DSH/space\`、\`H:/资料库\`、\`H:/模板\`） |`,
  `| GET | \`/dsh-ziliao/file?path=\` | 原图直出（限 \`H:/DSH/space\`、\`H:/资料库\`、\`H:/模板\`） |
| GET | \`/dsh-ziliao/thumb?path=&size=\` | 缩略图（长边 120~720，缓存键含尺寸） |
| POST | \`/dsh-ziliao/visual\` | 只跑画面终稿判定 |
| POST | \`/dsh-ziliao/purge\` | 过程稿移到回收站 \`{ids: []}\` |
| GET | \`/dsh-ziliao/trash\` | 列回收站批次 |
| POST | \`/dsh-ziliao/restore\` | 从回收站还原 \`{batch}\` 或 \`{items: []}\` |
| POST | \`/dsh-ziliao/gc\` | 清理无主缩略图 |
| POST | \`/dsh-ziliao/reveal\` | 在资源管理器定位 \`{path}\` |`)

rep('selftest',
  `25 项断言：空库、扫描、幂等、品牌/类型/日期识别、筛选、排序、登记、搜索、时间范围、移除不动文件。
自测会先备份真实索引，跑完恢复。`,
  `**\`build/selftest.mjs\`** — 58 项断言：空库、扫描、幂等、品牌/类型/日期识别、筛选、排序、
登记、搜索、时间范围、移除不动文件、白名单、早报排除。

**\`build/test-fixes.mjs\`** — 26 项断言，专测 2026-12-11 这批修复：
缩略图尺寸分离、画面判定不推翻 AI 登记、逐帧/预览目录挡截、尺寸后缀归组、
回收站还原、无主缩略图 GC、搜索覆盖品牌类型、登记层白名单。

两套都会先备份真实索引，跑完恢复：
\`\`\`bash
cd H:/DSH/space/资料库插件/bundle
ELECTRON_RUN_AS_NODE=1 "H:/DSH/程序/DeepSeek Harness.exe" build/selftest.mjs
ELECTRON_RUN_AS_NODE=1 "H:/DSH/程序/DeepSeek Harness.exe" build/test-fixes.mjs
\`\`\``)

// 收录范围补一句：登记层也挡
rep('whitelist-archive',
  `双保险：扫描时不收，查询时再挡一次 —— 即使手动 \`ziliao_archive\` 登记了
住德图、早报图或 psd，面板上也看不到。`,
  `**三重保险**：扫描时不收 → 登记时直接拒收 → 查询时再挡一次。
2026-12-11 起 \`ziliao_archive\` 遇到非爱屿/早报/逐帧会返回 \`{ ok: false, rejected }\`，
不再先写进索引再靠查询挡（避免索引里积攒面板永远看不到的脏记录）。`)

if (dry) {
  console.log('[dry] 将改', ids.length, '处:', ids.join(', '))
} else {
  writeFileSync(P, text, 'utf8')
  const back = readFileSync(P, 'utf8')
  if (back !== text) throw new Error('回读不一致')
  console.log('✅ README 改了', ids.length, '处:', ids.join(', '))
}
void before
