/**
 * README 更新：写入 B 方案（待确认品牌）与三大品牌白名单。
 * 用法：node build/patch-readme-brandreview.mjs [--dry]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const P = resolve(HERE, '..', 'README.md')
const dry = process.argv.includes('--dry')

let t = readFileSync(P, 'utf8')
const ids = []
function rep(id, o, n) {
  const c = t.split(o).length - 1
  if (c !== 1) throw new Error(`[${id}] 命中 ${c} 次`)
  t = t.replace(o, n)
  ids.push(id)
}

// 1) 收录范围：改成三大品牌
rep('scope-3brands',
  `## 收录范围：只收爱屿的图片

**品牌：只收爱屿。** 世家、住德、其他一律不收。

| 品牌 | 处理 |
|---|---|
| 爱屿 | 收录 |
| 住德 | 不收 |
| 世家 | 不收 |
| 其他（认不出） | 不收 |

采用**白名单**而非黑名单 —— 新增品牌或识别不出的文件，默认都不会污染资料库。`,
  `## 收录范围：三大品牌（爱屿 / 世家 / 住德）

**品牌：收爱屿、世家、住德三家。** 其他一律不收。

| 品牌 | 处理 |
|---|---|
| 爱屿 | 收录 |
| 世家 | 收录 |
| 住德 | 收录 |
| 其他（认不出 / 郑州地铁 IP） | 不收 |

> 2026-12-11 14:45 用户拍板放开到三大品牌。起因是面板上有了「待确认品牌」流程：
> 人工确认成世家或住德之后，那张图必须留在库里 —— 若白名单只放爱屿，
> 确认动作等于把图删掉，逻辑自相矛盾。
> 早上的「世家住德的不要，爱屿的要」已被这条取代。

采用**白名单**而非黑名单 —— 新增品牌或识别不出的文件，默认都不会污染资料库。`)

// 2) 品牌识别：加一节说清证据分级与人工确认
rep('brand-review-section',
  `### 品牌 IP 归属（据各自提示词与档案确认）`,
  `### 品牌怎么判出来的（证据分级）

每条记录都存了 \`brandSource\`，表示品牌依据来自哪里：

| brandSource | 含义 | 要不要人工确认 |
|---|---|---|
| \`asset-dir\` | 落在 \`H:\\资料库\\品牌元素\\<品牌>\\\` 下，目录名即权威 | 不用 |
| \`filename\` | 文件名里写了品牌词（\`爱屿-签约-华钻店.png\`） | 不用 |
| \`path\` | 只有目录路径含品牌词（\`爱屿签约海报/成品/华钻店.png\`） | **要确认** |
| \`workspace\` | 只靠工作区名推 | **要确认** |
| \`explicit\` | 登记时显式传了 \`brand\` | 不用 |
| \`manual\` | 人工在面板上点过 | 不用（已钉死） |

\`path\` 也算弱证据：路径含品牌只能说明这张图**放在了**某个品牌的工作区里，
不等于画面确实是该品牌。\`爱屿签约海报/成品/华钻店.png\` 路径含「爱屿」，
但画面是不是爱屿的签约海报，得人看一眼。

**为什么不做视觉自动识别**：实测过两套方案都不可用 ——
色相法在人像图上会把皮肤当世家橙（20 张真实爱屿图错判 6 张）；
LOGO 模板匹配 25 张只命中 10 张，且世家模板在无关图上都拿高分。
这需要真正的模型视觉理解，不是几百行 Pillow 代码能解决的。

### 品牌 IP 归属（据各自提示词与档案确认）`)

// 3) 面板说明补待确认流程
rep('panel-review',
  `- **点卡片**：右侧抽屉出大图、完整字段、路径；可复制路径、从索引移除`,
  `- **点卡片**：右侧抽屉出大图、完整字段、路径；可打开位置、复制路径、从索引移除
- **待确认品牌**：品牌证据弱的图，右上角按钮显示待确认数量，
  点开只列这些图；抽屉里有醒目的橙色确认条，点品牌即可钉死，之后不再被自动判定改动
- **卡片角标**：品牌待确认的卡片右上角标橙色「待确认」`)

// 4) 接口表补两个路由
rep('http-review',
  `| POST | \`/dsh-ziliao/reveal\` | 在资源管理器定位 \`{path}\` |`,
  `| POST | \`/dsh-ziliao/reveal\` | 在资源管理器定位 \`{path}\` |
| GET | \`/dsh-ziliao/review\` | 列待确认品牌的记录 |
| POST | \`/dsh-ziliao/confirm\` | 确认品牌 \`{items:[{id,brand}]}\` 或 \`{id,brand}\` |`)

// 5) 自测说明补第三套
rep('selftest-3sets',
  `**\`build/test-fixes.mjs\`** — 26 项断言，专测 2026-12-11 这批修复：`,
  `**\`build/test-brandreview.mjs\`** — 25 项断言，专测待确认品牌（B 方案）：
证据分级、弱证据入队、review 过滤、确认后钉死不被重算覆盖、非法品牌拒绝。

**\`build/test-fixes.mjs\`** — 33 项断言，专测 2026-12-11 这批修复：`)

if (dry) {
  console.log('[dry] README 将改', ids.length, '处:', ids.join(', '))
} else {
  writeFileSync(P, t, 'utf8')
  if (readFileSync(P, 'utf8') !== t) throw new Error('回读不一致')
  console.log('✅ README 改了', ids.length, '处:', ids.join(', '))
}
