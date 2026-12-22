/**
 * 资料库 · 面板客户端
 *
 * 侧栏挂一个「资料库」图标，主区是一个可检索的产物索引：
 *   顶部：搜索 + 品牌筛选 + 类型筛选 + 时间筛选 + 扫描按钮
 *   主体：卡片网格，每张卡片直接出缩略图（原图直出，不落地缩略图文件）
 *   点卡片：右侧详情，显示完整信息 + 大图预览 + 在资源管理器定位
 *
 * 数据全部来自宿主 /dsh-ziliaoku/index，本文件不存任何业务数据。
 */

window.__ModuleLoader__.load({
  id: 'dsh-ziliaoku',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo } = React

    const NS = 'dsh-ziliaoku'
    const PANEL_ID = 'ziliao'

    const CSS = `
.zl-root{--zl-bg:#f6f7f9;--zl-surface:#fff;--zl-surface2:#fafbfc;--zl-hover:#f1f3f6;
--zl-text:#1f2328;--zl-sub:#5b6472;--zl-caption:#98a2b3;--zl-border:#e5e8ee;
--zl-pri:#3b6ef6;--zl-ok:#12b76a;--zl-warn:#f79009;
min-height:100%;overflow-y:auto;background:var(--zl-bg);color:var(--zl-text);
font-size:13px;line-height:1.55;box-sizing:border-box}
html[data-zl-theme="dark"] .zl-root{--zl-bg:#17181b;--zl-surface:#1f2126;--zl-surface2:#232529;
--zl-hover:#282b31;--zl-text:#e8eaed;--zl-sub:#b6bac2;--zl-caption:#8a8f98;--zl-border:#2f333a;--zl-pri:#4c7ef7}
.zl-root *{box-sizing:border-box}
.zl-wrap{padding:16px 18px 32px;max-width:1500px;margin:0 auto}
.zl-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
.zl-head h1{font-size:17px;font-weight:650;margin:0;letter-spacing:.2px}
.zl-count{font-size:12px;color:var(--zl-caption)}
.zl-head .sp{margin-left:auto}
/* 标签页：资料库（看产物）/ 设置（资料来源、仓库、规则、维护） */
.zl-tabs{display:flex;align-items:center;gap:2px;border-bottom:1px solid var(--zl-border);margin-bottom:14px}
.zl-tab{appearance:none;border:0;background:transparent;color:var(--zl-sub);font-size:13px;font-weight:550;
 padding:7px 14px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;transition:.15s}
.zl-tab:hover{color:var(--zl-text)}
.zl-tab.on{color:var(--zl-pri);border-bottom-color:var(--zl-pri)}
.zl-tab .n{font-size:10.5px;color:var(--zl-caption);margin-left:5px}
.zl-tab.on .n{color:var(--zl-pri)}
.zl-btn{appearance:none;border:1px solid var(--zl-border);background:var(--zl-surface);
color:var(--zl-sub);font-size:12px;padding:6px 12px;border-radius:8px;cursor:pointer;
display:inline-flex;align-items:center;gap:6px;transition:.15s}
.zl-btn:hover{background:var(--zl-hover);color:var(--zl-text)}
.zl-btn:disabled{opacity:.55;cursor:default}
.zl-btn.danger{border-color:#e5484d;color:#d92d20}
.zl-btn.danger:hover{background:#fef3f2;color:#b42318}
html[data-zl-theme="dark"] .zl-btn.danger{color:#ff8a8f}
html[data-zl-theme="dark"] .zl-btn.danger:hover{background:#2c1a1c}
.zl-btn.pri{background:var(--zl-pri);border-color:var(--zl-pri);color:#fff}
.zl-btn.pri:hover{filter:brightness(1.06);color:#fff}
.zl-search{position:relative;flex:1 1 220px;min-width:160px;max-width:340px}
.zl-search input{width:100%;height:32px;padding:0 30px 0 30px;border-radius:8px;
border:1px solid var(--zl-border);background:var(--zl-surface);color:var(--zl-text);font-size:12.5px;outline:none}
.zl-search input:focus{border-color:var(--zl-pri);box-shadow:0 0 0 3px rgba(59,110,246,.12)}
.zl-search svg{position:absolute;left:9px;top:9px;width:14px;height:14px;color:var(--zl-caption)}
.zl-search .clr{position:absolute;right:6px;top:6px;width:20px;height:20px;border:0;
background:transparent;color:var(--zl-caption);cursor:pointer;border-radius:50%;font-size:14px;line-height:1}
.zl-search .clr:hover{background:var(--zl-hover);color:var(--zl-text)}
.zl-filters{display:flex;flex-direction:column;gap:8px;margin-bottom:14px}
.zl-frow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.zl-frow>.lbl{font-size:11.5px;color:var(--zl-caption);flex:0 0 auto;min-width:30px}
.zl-chip{appearance:none;border:1px solid var(--zl-border);background:var(--zl-surface);
color:var(--zl-sub);font-size:11.5px;padding:3px 10px;border-radius:999px;cursor:pointer;
display:inline-flex;align-items:center;gap:5px;transition:.15s;white-space:nowrap}
.zl-chip:hover{background:var(--zl-hover)}
.zl-chip.on{background:var(--zl-pri);border-color:var(--zl-pri);color:#fff}
.zl-chip .n{opacity:.62;font-size:10.5px}
.zl-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(168px,1fr))}
.zl-card{border:1px solid var(--zl-border);background:var(--zl-surface);border-radius:10px;
overflow:hidden;cursor:pointer;transition:.15s;display:flex;flex-direction:column}
.zl-card:hover{border-color:var(--zl-pri);box-shadow:0 3px 12px rgba(16,24,40,.09);transform:translateY(-1px)}
.zl-card.on{border-color:var(--zl-pri);box-shadow:0 0 0 2px rgba(59,110,246,.18)}
.zl-thumb{position:relative;aspect-ratio:4/3;background:var(--zl-surface2);
display:flex;align-items:center;justify-content:center;overflow:hidden}
.zl-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.zl-thumb .ph{font-size:11px;font-weight:700;color:var(--zl-caption);letter-spacing:.5px;
text-transform:uppercase;padding:8px;text-align:center;word-break:break-all}
.zl-thumb .ph.doc{font-size:19px;letter-spacing:.5px;color:var(--zl-sub);opacity:.72}
.zl-thumb .badge{position:absolute;left:6px;top:6px;font-size:10px;padding:1.5px 6px;border-radius:5px;
background:rgba(0,0,0,.62);color:#fff;backdrop-filter:blur(3px);letter-spacing:.2px}
.zl-thumb .badge.draft{background:rgba(180,83,9,.86)}
/* 待归类勾选框：左上角，点它只选中不打开抽屉 */
.zl-thumb .pick{position:absolute;left:6px;top:6px;z-index:2;width:20px;height:20px;
border-radius:5px;border:1.6px solid rgba(255,255,255,.9);background:rgba(16,24,40,.42);
cursor:pointer;display:flex;align-items:center;justify-content:center;
backdrop-filter:blur(2px);transition:.12s}
.zl-thumb .pick:hover{background:rgba(16,24,40,.66);transform:scale(1.06)}
.zl-thumb .pick.on{background:var(--zl-pri);border-color:var(--zl-pri)}
.zl-thumb .pick svg{width:12px;height:12px;color:#fff;opacity:0;transition:.12s}
.zl-thumb .pick.on svg{opacity:1}
.zl-card.picked{border-color:var(--zl-pri);box-shadow:0 0 0 2px rgba(59,110,246,.24)}
/* 批量操作条 */
.zl-bulk{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:70;
display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:12px;
background:var(--zl-surface);border:1px solid var(--zl-border);
box-shadow:0 8px 28px rgba(16,24,40,.18);font-size:12px}
.zl-bulk .n{color:var(--zl-sub);margin-right:4px}
.zl-bulk .zl-btn{padding:5px 11px}
.zl-meta{padding:8px 9px 9px;display:flex;flex-direction:column;gap:4px;flex:1}
.zl-title{font-size:12px;font-weight:550;line-height:1.35;overflow:hidden;
display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-all}
.zl-sub{display:flex;align-items:center;gap:5px;font-size:10.5px;color:var(--zl-caption);flex-wrap:wrap}
.zl-tag{font-size:10px;padding:1px 5px;border-radius:4px;background:var(--zl-hover);color:var(--zl-sub);white-space:nowrap}
.zl-empty{padding:52px 16px;text-align:center;color:var(--zl-caption);font-size:13px;line-height:1.9}
.zl-empty b{display:block;font-size:14px;color:var(--zl-sub);margin-bottom:6px;font-weight:600}
.zl-bind-section{margin:0 0 14px;padding:12px 14px;border:1px solid var(--zl-border);background:var(--zl-surface);border-radius:10px}
.zl-bind-section-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.zl-bind-section-head strong{font-size:13px}
.zl-bind-section-head .hint{color:var(--zl-caption);font-size:11.5px;flex:1 1 280px}
.zl-bind-accordion{margin-top:10px;border-top:1px solid var(--zl-border);padding-top:8px}
.zl-bind-list{overflow:auto;padding:8px 16px;min-height:120px}
.zl-bind-row{display:flex;align-items:flex-start;gap:10px;padding:10px 4px;border-bottom:1px solid var(--zl-border)}
.zl-bind-row input{margin:3px 0 0;flex:0 0 auto;width:16px;height:16px}
.zl-bind-row .info{min-width:0;flex:1}.zl-bind-row .name{font-weight:600}.zl-bind-row .path{font:11px ui-monospace,Consolas,monospace;color:var(--zl-caption);word-break:break-all}
.zl-bind-note{padding:10px 14px;border-radius:8px;background:var(--zl-hover);color:var(--zl-sub);margin:10px 14px}
.zl-bind-status{font-size:11px;color:var(--zl-sub);max-width:340px;overflow-wrap:anywhere}
.zl-drawer{position:fixed;right:0;top:0;bottom:0;width:min(420px,92vw);z-index:60;
background:var(--zl-surface);border-left:1px solid var(--zl-border);
box-shadow:-8px 0 28px rgba(16,24,40,.12);display:flex;flex-direction:column;
animation:zl-in .18s ease}
@keyframes zl-in{from{transform:translateX(18px);opacity:.5}to{transform:none;opacity:1}}
.zl-dh{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--zl-border)}
.zl-dh .t{font-size:13px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zl-db{flex:1;overflow-y:auto;padding:14px}
.zl-preview{background:var(--zl-surface2);border:1px solid var(--zl-border);border-radius:8px;
display:flex;align-items:center;justify-content:center;min-height:180px;margin-bottom:14px;overflow:hidden}
.zl-preview img{max-width:100%;max-height:340px;display:block}
.zl-preview .ph{padding:28px 16px;font-size:12px;color:var(--zl-caption);text-align:center;line-height:1.8}
.zl-preview.doc{align-items:stretch;justify-content:stretch;padding:0;min-height:120px;max-height:420px;overflow:auto}
.zl-doctext{margin:0;padding:10px 12px;width:100%;text-align:left;
font:12px/1.75 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word;color:var(--zl-sub)}
.zl-docnote{font-size:11px;color:var(--zl-caption);padding:6px 2px 0}
.zl-kv{display:grid;grid-template-columns:66px 1fr;gap:7px 10px;font-size:12px;margin-bottom:14px}
.zl-kv dt{color:var(--zl-caption);font-size:11.5px}
.zl-kv dd{margin:0;word-break:break-all;color:var(--zl-sub)}
.zl-kv dd.path{font-family:ui-monospace,Consolas,monospace;font-size:11px;line-height:1.5}
.zl-df{padding:10px 14px;border-top:1px solid var(--zl-border);display:flex;gap:8px;flex-wrap:wrap}
.zl-mask{position:fixed;inset:0;z-index:55;background:rgba(16,24,40,.18)}
.zl-collapse{flex:0 0 auto}
.zl-more{display:flex;justify-content:center;padding:18px 0 4px}
.zl-more .zl-btn{padding:8px 22px}
.zl-load-sentinel{height:1px;width:100%}
.zl-full{position:fixed;inset:0;z-index:90;background:rgba(10,12,16,.9);
display:flex;align-items:center;justify-content:center;padding:32px}
.zl-full img{max-width:100%;max-height:100%;object-fit:contain;
box-shadow:0 12px 48px rgba(0,0,0,.5);border-radius:4px}
.zl-full-close{position:absolute;right:20px;top:16px;width:36px;height:36px;
border:0;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;
font-size:17px;cursor:pointer;line-height:1}
.zl-full-close:hover{background:rgba(255,255,255,.26)}
.zl-full-origin{position:absolute;right:20px;top:60px;padding:7px 14px;
border:1px solid rgba(255,255,255,.3);border-radius:7px;background:rgba(255,255,255,.12);
color:#fff;font-size:12px;cursor:pointer}
.zl-full-origin:hover{background:rgba(255,255,255,.24)}
.zl-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:80;
background:rgba(24,26,30,.93);color:#fff;font-size:12px;padding:8px 16px;border-radius:8px;
box-shadow:0 6px 20px rgba(0,0,0,.22);animation:zl-in .18s ease}
.zl-scanning{display:inline-block;width:11px;height:11px;border:1.6px solid currentColor;
border-right-color:transparent;border-radius:50%;animation:zl-spin .7s linear infinite}
@keyframes zl-spin{to{transform:rotate(360deg)}}
/* 知识库区块：Obsidian 仓库设置 + 候选规则 */
.zl-kb{margin:0 0 14px;padding:12px 14px;border:1px solid var(--zl-border);background:var(--zl-surface);border-radius:10px}
.zl-kb-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.zl-kb-head strong{font-size:13px}
.zl-kb-head .hint{color:var(--zl-caption);font-size:11.5px;flex:1 1 260px}
.zl-kb-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--zl-border)}
.zl-kb-row:last-child{border-bottom:0}
.zl-kb-row .lbl{font-size:11.5px;color:var(--zl-caption);flex:0 0 96px}
.zl-kb-row input{flex:1 1 200px;min-width:0;height:30px;padding:0 10px;border-radius:8px;
border:1px solid var(--zl-border);background:var(--zl-surface);color:var(--zl-text);font-size:12px;outline:none;font-family:inherit}
.zl-kb-row input[type="number"]{flex:0 0 92px}
.zl-kb-row input:focus{border-color:var(--zl-pri);box-shadow:0 0 0 3px rgba(59,110,246,.12)}
.zl-kb-status{font-size:11.5px;color:var(--zl-sub);overflow-wrap:anywhere;padding:6px 0 0}
.zl-kb-note{padding:8px 10px;border-radius:8px;background:var(--zl-hover);color:var(--zl-sub);font-size:11.5px;margin-top:8px}
.zl-kb-accordion{margin-top:8px;border-top:1px solid var(--zl-border);padding-top:4px}
.zl-kb-cands{display:flex;flex-direction:column;gap:4px;margin-top:8px}
.zl-kb-cand{display:flex;align-items:flex-start;gap:8px;font-size:12px;padding:6px 8px;border-radius:7px;background:var(--zl-surface2)}
.zl-kb-cand input{margin:2px 0 0;flex:0 0 auto;width:15px;height:15px;padding:0;border-radius:3px}
.zl-kb-cand .txt{min-width:0;flex:1;word-break:break-word}
.zl-kb-cand .c{color:var(--zl-caption);font-size:10.5px;margin-top:2px}
.zl-kb-sec{font-size:11.5px;font-weight:600;margin:10px 0 2px}
.zl-kb-rules{margin:4px 0 0;padding-left:18px;font-size:11.5px;color:var(--zl-sub)}
.zl-kb-rules li{margin:2px 0}
/* 抽屉里的返工记录 / 改稿史 */
.zl-sub-block{margin-top:12px;padding-top:10px;border-top:1px solid var(--zl-border)}
.zl-sub-block .t{font-size:12px;font-weight:600;margin-bottom:6px}
.zl-sub-block .empty{font-size:11.5px;color:var(--zl-caption)}
.zl-rw{border:1px solid var(--zl-border);border-radius:8px;padding:7px 9px;margin-bottom:6px;background:var(--zl-surface2)}
.zl-rw .d{font-size:10.5px;color:var(--zl-caption);margin-bottom:2px}
.zl-rw .p{font-size:12px;color:var(--zl-text)}
.zl-rw .c{font-size:11.5px;color:var(--zl-sub);margin-top:2px}
.zl-ver{display:flex;align-items:center;gap:9px;padding:6px 0;border-bottom:1px solid var(--zl-border)}
.zl-ver:last-child{border-bottom:0}
.zl-ver img{width:56px;height:42px;object-fit:cover;border-radius:5px;flex:0 0 auto;
border:1px solid var(--zl-border);background:var(--zl-surface2)}
.zl-ver .info{min-width:0;flex:1}
.zl-ver .name{font-size:11.5px;word-break:break-all}
.zl-ver .c{font-size:10.5px;color:var(--zl-caption);word-break:break-all}
.zl-form{margin-top:8px;display:flex;flex-direction:column;gap:7px}
.zl-form label{font-size:11.5px;color:var(--zl-caption);display:block;margin-bottom:2px}
.zl-form input,.zl-form textarea{width:100%;border-radius:8px;border:1px solid var(--zl-border);
background:var(--zl-surface);color:var(--zl-text);font-size:12px;padding:6px 9px;outline:none;font-family:inherit}
.zl-form textarea{min-height:52px;resize:vertical}
.zl-form input:focus,.zl-form textarea:focus{border-color:var(--zl-pri);box-shadow:0 0 0 3px rgba(59,110,246,.12)}
.zl-form .row{display:flex;gap:8px;align-items:center}
@media (max-width:560px){.zl-wrap{padding:12px 12px 28px}
.zl-grid{grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:9px}}
`

    /** 跟随宿主深浅色。 */
    function hostIsDark() {
      try {
        const probe = document.querySelector('.zl-root')?.parentElement || document.body || document.documentElement
        const cs = getComputedStyle(probe)
        const read = (v) => {
          const m = String(v || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
          if (!m) return undefined
          return (0.2126 * +m[1] + 0.7152 * +m[2] + 0.0722 * +m[3]) / 255
        }
        const lum = read(cs.color)
        if (lum !== undefined) return lum > 0.6
        const bg = read(cs.backgroundColor)
        if (bg !== undefined) return bg < 0.5
      } catch (_e) {}
      return false
    }

    const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i
    /** 文档类型：能读正文，面板给文字预览而不是缩略图。 */
    const DOC_EXT_RE = /\.(md|txt|docx|xlsx|pptx|doc|xls|ppt)$/i
    /** 老格式：读之前要先转成新格式，可能要十几秒。 */
    const LEGACY_DOC_RE = /\.(doc|xls|ppt)$/i

    /** 每页卡片数：一次只渲染这么多，滚到底再追加，避免几百张图卡死。 */
    const PAGE_SIZE = 12

    function fileUrl(path) {
      return '/dsh-ziliaoku/file?path=' + encodeURIComponent(path)
    }

    /**
     * 缩略图地址。
     *
     * 面板一次要显示几十张卡片，直接读原图会卡死 ——
     * 实测 555 张终版图共 3.7 GB，单张中位数 2.5 MB，最大 360 MB。
     * 缩略图由宿主用 Pillow 生成（长边 360，JPEG q82），实测 10 MB → 23 KB。
     */
    function thumbUrl(path, size) {
      return '/dsh-ziliaoku/thumb?size=' + (size || 360) + '&path=' + encodeURIComponent(path)
    }

    function fmtSize(n) {
      if (!n) return ''
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB'
      return (n / 1024 / 1024).toFixed(1) + ' MB'
    }

    function fmtDate(d) {
      if (!d) return ''
      const s = String(d)
      return s.length >= 10 ? s.slice(0, 10) : s
    }

    function extLabel(ext) {
      return String(ext || '').replace('.', '').toUpperCase() || '文件'
    }

    /* ============================ 面板 ============================ */
    function Ziliao(props) {
      const t = props.t
      const [data, setData] = useState({ items: [], brands: {}, types: {}, total: 0, count: 0 })
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      // 防乱序：筛选切换时只有最后发出的请求能改状态/数据。
      const indexRequestSeq = React.useRef(0)
      const indexController = React.useRef(null)
      const [q, setQ] = useState('')
      // 输入框的即时值 vs 真正去打接口的值：每次按键都打全量 /index，
      // 几百条时输入会一顿一顿的。250ms 内没有新按键才发请求。
      const [qLive, setQLive] = useState('')
      const [brand, setBrand] = useState('')
      const [type, setType] = useState('')
      const [range, setRange] = useState('all')
      const [sel, setSel] = useState(null)
      const [visualStatus, setVisualStatus] = useState('')
      const [visualCandidates, setVisualCandidates] = useState([])
      const [visualBusy, setVisualBusy] = useState(false)
      // 识图能力配置：引擎偏好、OCR 运行时安装与状态。只在设置页显式操作。
      const [modelBusy, setModelBusy] = useState('')
      const [modelStatus, setModelStatus] = useState('')
      const [visualSetup, setVisualSetup] = useState(null)
      // 文档正文：抽屉里点开文档时按需读一次，只读不改
      const [docText, setDocText] = useState(null)
      const [toast, setToast] = useState('')
      const [busy, setBusy] = useState('')
      // 默认只看终版；打开后连过程稿一起看
      const [showDrafts, setShowDrafts] = useState(false)
      // 标签页：资料库（检索与浏览）/ 设置（要配的那些东西）
      const [tab, setTab] = useState('library')
      const [full, setFull] = useState(false)
      const [fullOriginal, setFullOriginal] = useState(false)
      // 回收站：以前只有「删除过程稿」写进去，没有任何读回的入口，
      // README 说「可恢复」但面板上找不到路。
      // 只显示品牌证据弱的记录，逐张人工定品牌
      const [onlyReview, setOnlyReview] = useState(false)
      // 批量归类的已选集合（存 id）
      const [picked, setPicked] = useState(() => new Set())
      const [trashOpen, setTrashOpen] = useState(false)
      const [trash, setTrash] = useState({ batches: [] })
      // 分页：一次只渲染一页卡片，避免几百张图同时进 DOM
      const [shown, setShown] = useState(PAGE_SIZE)
      const loadMoreRef = React.useRef(null)
      // 滚到底自动加载下一页；没有 IntersectionObserver 时保留「加载更多」按钮兜底
      useEffect(() => {
        const el = loadMoreRef.current
        if (!el || typeof IntersectionObserver !== 'function') return undefined
        const io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE_SIZE)
        }, { rootMargin: '240px' })
        io.observe(el)
        return () => io.disconnect()
      }, [shown])
      const [bindOpen, setBindOpen] = useState(false)
      const [bindData, setBindData] = useState(null)
      const [bindSelected, setBindSelected] = useState(new Set())
      const [bindSavedIds, setBindSavedIds] = useState(new Set())
      const [bindSearch, setBindSearch] = useState('')
      const [bindBusy, setBindBusy] = useState(false)
      const [bindStatus, setBindStatus] = useState('')
      const [localBusy, setLocalBusy] = useState(false)
      const [localStatus, setLocalStatus] = useState('')
      const [sourceOpen, setSourceOpen] = useState(true)
      const [clearBusy, setClearBusy] = useState(false)
      const [clearStatus, setClearStatus] = useState('')
      // Obsidian 仓库：返工卡片、候选规则、正式规则的落点
      const [kbConfig, setKbConfig] = useState(null)
      const [vaultPath, setVaultPath] = useState('')
      const [reworkDir, setReworkDir] = useState('')
      const [candidateDir, setCandidateDir] = useState('')
      const [rulesDir, setRulesDir] = useState('')
      const [ledgerDir, setLedgerDir] = useState('')
      const [threshold, setThreshold] = useState(5)
      const [kbAdvanced, setKbAdvanced] = useState(false)
      const [kbBusy, setKbBusy] = useState('')
      const [kbStatus, setKbStatus] = useState('')
      // 正式规则（只读展示：全局 / 当前工作区）
      const [rules, setRules] = useState({ global: [], scope: [], scopeName: '' })
      // 候选规则：汇总出来的同类原因 + 人工勾选
      const [candidates, setCandidates] = useState([])
      const [candPicked, setCandPicked] = useState(new Set())
      const [candThreshold, setCandThreshold] = useState(5)
      const [candScope, setCandScope] = useState('')
      const [candStatus, setCandStatus] = useState('')
      // 抽屉里的返工记录表单
      const [rwOpen, setRwOpen] = useState(false)
      const [rwPhenomenon, setRwPhenomenon] = useState('')
      const [rwCause, setRwCause] = useState('')
      const [rwPath, setRwPath] = useState('')
      const [rwStatus, setRwStatus] = useState('')
      const [rwBusy, setRwBusy] = useState(false)

      const showToast = useCallback((msg) => {
        setToast(msg)
        window.setTimeout(() => setToast(''), 2400)
      }, [])

      /** 切标签页：离开资料库时收起抽屉，避免浮层压住设置页。 */
      const switchTab = useCallback((next) => {
        setTab(next)
        if (next !== 'library') { setFull(false); setSel(null); setTrashOpen(false) }
      }, [])

      /** 时间筛选 → from 参数 */
      const fromOf = useCallback((r) => {
        if (r === 'all') return ''
        const d = new Date()
        const days = r === '7' ? 7 : r === '30' ? 30 : 90
        d.setDate(d.getDate() - days)
        const p = (n) => (n < 10 ? '0' + n : '' + n)
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
      }, [])

      const load = useCallback(async () => {
        const requestSeq = ++indexRequestSeq.current
        if (indexController.current) indexController.current.abort()
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        indexController.current = controller
        setLoading(true)
        setError('')
        try {
          const sp = new URLSearchParams()
          if (brand) sp.set('brand', brand)
          if (type) sp.set('type', type)
          if (q.trim()) sp.set('q', q.trim())
          if (showDrafts) sp.set('drafts', '1')
          if (onlyReview) sp.set('review', '1')
          const from = fromOf(range)
          if (from) sp.set('from', from)
          const res = await fetch('/dsh-ziliaoku/index?' + sp.toString(), {
            cache: 'no-store',
            ...(controller ? { signal: controller.signal } : {}),
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const json = await res.json()
          if (requestSeq !== indexRequestSeq.current) return null
          if (json && json.ok === false) throw new Error(json.error || '读取失败')
          setData(json || { items: [], brands: {}, types: {}, total: 0, count: 0 })
          return json || { items: [], brands: {}, types: {}, total: 0, count: 0 }
        } catch (err) {
          if (requestSeq === indexRequestSeq.current && !(err && err.name === 'AbortError')) {
            setError(String((err && err.message) || err))
          }
          return null
        } finally {
          if (requestSeq === indexRequestSeq.current) setLoading(false)
        }
      }, [brand, type, q, range, fromOf, showDrafts, onlyReview])

      useEffect(() => { load() }, [load])
      useEffect(() => () => {
        indexRequestSeq.current++
        if (indexController.current) indexController.current.abort()
      }, [])

      // 文档正文：抽屉里选中一份文档时读一次（md / txt / docx / xlsx / pptx）。
      // 只读不改：正文不进索引，按需现读，关闭抽屉就丢掉。
      useEffect(() => {
        const ext = String((sel && sel.ext) || '').toLowerCase()
        if (!sel || !DOC_EXT_RE.test(ext)) { setDocText(null); return undefined }
        let alive = true
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        setDocText({ path: sel.path, loading: true })
        const sp = new URLSearchParams({ path: sel.path, maxChars: '20000' })
        fetch('/dsh-ziliaoku/text?' + sp.toString(), { cache: 'no-store', ...(controller ? { signal: controller.signal } : {}) })
          .then(async (res) => {
            const json = await res.json().catch(() => null)
            if (!alive) return
            if (!res.ok || !json || json.ok === false) {
              setDocText({ path: sel.path, loading: false, error: (json && (json.error || json.reason)) || ('HTTP ' + res.status) })
              return
            }
            setDocText({
              path: sel.path,
              loading: false,
              text: String(json.text || ''),
              kind: String(json.kind || ''),
              truncated: json.truncated === true,
            })
          })
          .catch((err) => {
            if (alive && !(err && err.name === 'AbortError')) setDocText({ path: sel.path, loading: false, error: String((err && err.message) || err) })
          })
        return () => { alive = false; if (controller) controller.abort() }
      }, [sel && sel.path])

      // 防抖：qLive 停下来 250ms 才同步给 q，q 变了才触发 load
      useEffect(() => {
        if (qLive === q) return undefined
        const timer = window.setTimeout(() => setQ(qLive), 250)
        return () => window.clearTimeout(timer)
      }, [qLive, q])

      // 筛选条件变了，回到第一页
      useEffect(() => { setShown(PAGE_SIZE) }, [brand, type, q, range, showDrafts, onlyReview])
      // 离开待确认视图就清掉选中，避免下次进来还带着上次的勾
      useEffect(() => { if (!onlyReview) setPicked(new Set()) }, [onlyReview])

      /* ==================== 知识库：配置 / 返工 / 规则 ==================== */

      /** 读知识库只读面：配置 + 正式规则 + 某个成品的返工记录。 */
      const fetchKnowledge = useCallback(async (path) => {
        const sp = new URLSearchParams()
        if (path) sp.set('path', path)
        const res = await fetch('/dsh-ziliaoku/knowledge?' + sp.toString(), { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok || !json || json.ok === false) {
          throw new Error((json && (json.error || json.reason)) || ('HTTP ' + res.status))
        }
        return json
      }, [])

      /** 把宿主返回的配置写进表单。 */
      const applyKnowledgeConfig = useCallback((cfg) => {
        const c = cfg || {}
        setKbConfig(c)
        setVaultPath(c.vaultPath || '')
        setReworkDir(c.reworkDir || '')
        setCandidateDir(c.candidateDir || '')
        setRulesDir(c.rulesDir || '')
        setLedgerDir(c.ledgerDir || '')
        setThreshold(Number(c.summarizeThreshold) || 5)
      }, [])

      /** 打开面板时读一次配置与正式规则。 */
      useEffect(() => {
        let alive = true
        const boot = async () => {
          try {
            const json = await fetchKnowledge()
            if (!alive) return
            applyKnowledgeConfig(json.config)
            setRules(json.rules || { global: [], scope: [], scopeName: '' })
          } catch (err) {
            if (alive) setKbStatus('读取知识库设置失败：' + String((err && err.message) || err))
          }
        }
        boot()
        return () => { alive = false }
      }, [fetchKnowledge, applyKnowledgeConfig])

      const checkVisualSetup = useCallback(async () => {
        try {
          const res = await fetch('/api/dsh-ziliaoku/visual-setup', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'setup' }), cache: 'no-store',
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setVisualSetup(json)
          return json
        } catch (err) {
          setModelStatus('识别能力检测失败：' + String((err && err.message) || err))
          return null
        }
      }, [])

      const switchVisualEngine = useCallback(async (engine) => {
        if (modelBusy) return
        if (engine === 'agent' && typeof window.confirm === 'function'
          && !window.confirm('Agent 图片模型在云端运行：选择后每次识别都会把图片发送给云端模型，可能产生扣费。确定切换到 Agent？')) return
        setModelBusy('engine'); setModelStatus('正在切换识图引擎…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/visual-setup', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'visual_engine', engine }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setVisualCandidates([]); setVisualStatus('')
          await checkVisualSetup()
          const label = { auto: '自动（免费优先）', ocr: 'OCR 文字识别', rule: '颜色规则', agent: 'Agent 图片模型（云端计费）' }[engine] || engine
          setModelStatus('已切换识图引擎：' + label)
        } catch (err) {
          setModelStatus('切换识图引擎失败：' + String((err && err.message) || err))
        } finally { setModelBusy('') }
      }, [modelBusy, checkVisualSetup])

      const installOcrRuntime = useCallback(async () => {
        if (modelBusy) return
        if (typeof window.confirm === 'function' && !window.confirm('将把 OCR 运行时（rapidocr_onnxruntime + onnxruntime + opencv 等，约 250 MB 依赖）下载安装到插件自己的数据目录，不改系统 Python。首次安装可能较慢。继续？')) return
        setModelBusy('ocr'); setModelStatus('正在安装 OCR 运行时（首次约需几分钟）…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/visual-setup', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'ocr_install' }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setModelStatus(json.hint || 'OCR 运行时已就绪')
          await checkVisualSetup()
        } catch (err) {
          setModelStatus('OCR 运行时安装失败：' + String((err && err.message) || err))
        } finally { setModelBusy('') }
      }, [modelBusy, checkVisualSetup])

      useEffect(() => { checkVisualSetup() }, [checkVisualSetup])

      /** 只刷新正式规则（不碰正在编辑的输入框）。 */
      const refreshRules = useCallback(async () => {
        try {
          const json = await fetchKnowledge()
          setRules(json.rules || { global: [], scope: [], scopeName: '' })
          return { ok: true }
        } catch (err) {
          return { ok: false, message: String((err && err.message) || err) }
        }
      }, [fetchKnowledge])

      /** 保存 Obsidian 仓库设置。 */
      const saveKnowledgeConfig = useCallback(async () => {
        if (kbBusy) return
        setKbBusy('config'); setKbStatus('保存中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/knowledge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'config',
              config: {
                vaultPath: vaultPath.trim(),
                reworkDir: reworkDir.trim(),
                candidateDir: candidateDir.trim(),
                rulesDir: rulesDir.trim(),
                ledgerDir: ledgerDir.trim(),
                summarizeThreshold: Number(threshold) || 5,
              },
            }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && (json.reason || json.error)) || ('HTTP ' + res.status))
          }
          applyKnowledgeConfig(json.config)
          setCandThreshold(Number((json.config || {}).summarizeThreshold) || 5)
          await refreshRules()
          setKbStatus('已保存')
        } catch (err) {
          setKbStatus('保存失败：' + String((err && err.message) || err))
        } finally {
          setKbBusy('')
        }
      }, [kbBusy, vaultPath, reworkDir, candidateDir, rulesDir, ledgerDir, threshold, applyKnowledgeConfig, refreshRules])

      /** 选 Obsidian 仓库目录（本机绝对路径）。 */
      const browseVault = useCallback(async () => {
        const uiWorkspace = props.ctx && props.ctx.get && props.ctx.get('uiWorkspace')
        if (!uiWorkspace || typeof uiWorkspace.pickDirectory !== 'function') {
          setKbStatus('当前 DSH 环境不支持浏览本地文件夹。')
          return
        }
        setKbBusy('browse'); setKbStatus('正在打开文件夹选择器…')
        try {
          const path = await uiWorkspace.pickDirectory()
          if (!path) { setKbStatus('已取消，没有更改仓库路径。'); return }
          setVaultPath(path)
          setKbStatus('已选择：' + path + '（点「保存」生效）')
        } catch (err) {
          setKbStatus('选择文件夹失败：' + String((err && err.message) || err))
        } finally {
          setKbBusy('')
        }
      }, [props.ctx])

      /** 汇总返工卡片，按原因归类列候选。 */
      const summarizeRework = useCallback(async () => {
        if (kbBusy) return
        setKbBusy('summarize'); setCandStatus('汇总中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/knowledge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'summarize', input: { threshold: Number(candThreshold) || 5, scope: candScope.trim() } }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && (json.reason || json.error)) || ('HTTP ' + res.status))
          }
          const list = Array.isArray(json.candidates) ? json.candidates : []
          setCandidates(list)
          setCandPicked(new Set())
          setCandStatus(`汇总完成：${json.cards || 0} 张返工卡片，${list.length} 条达到阈值；清单写入 ${json.file || '候选规则清单'}`)
        } catch (err) {
          setCandStatus('汇总失败：' + String((err && err.message) || err))
        } finally {
          setKbBusy('')
        }
      }, [kbBusy, candThreshold, candScope])

      /** 把勾选的候选升级为正式规则。没勾选就不发请求。 */
      const promoteCandidates = useCallback(async () => {
        const picked = candidates.filter((c) => candPicked.has(c.cause)).map((c) => c.cause)
        if (!picked.length) { setCandStatus('先勾选要升级的规则'); return }
        if (kbBusy) return
        setKbBusy('promote'); setCandStatus('升级中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/knowledge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'promote', input: { rules: picked, scope: candScope.trim() } }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && (json.reason || json.error)) || ('HTTP ' + res.status))
          }
          const added = Array.isArray(json.added) ? json.added : []
          setCandStatus(`已升级 ${added.length} 条正式规则`
            + (added.length < picked.length ? `（${picked.length - added.length} 条已存在，未重复写入）` : '')
            + `：${json.file || ''}`)
          setCandPicked(new Set())
          await refreshRules()
        } catch (err) {
          setCandStatus('升级失败：' + String((err && err.message) || err))
        } finally {
          setKbBusy('')
        }
      }, [candidates, candPicked, kbBusy, refreshRules, candScope])

      const classifySelectedVisual = useCallback(async () => {
        if (!sel || visualBusy) return
        const pref = (visualSetup && visualSetup.preference) || 'auto'
        const agentChosen = pref === 'agent'
        const confirmText = agentChosen
          ? '当前选择的是 Agent 图片模型（云端），将把这张图片发送给云端模型，可能产生扣费。确定继续？'
          : '将在本机识别当前图片（不调用云端模型、不扣费）；只生成候选，不自动改品牌。继续？'
        if (typeof window.confirm === 'function' && !window.confirm(confirmText)) return
        setVisualBusy(true); setVisualStatus(agentChosen ? '正在发送当前图片给云端 Agent 图片模型…' : '正在本机识别当前图片…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/visual-brand', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'classify', input: { ids: [sel.id], limit: 1, engine: pref } }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          const rows = Array.isArray(json.candidates) ? json.candidates : []
          setVisualCandidates(rows)
          const row = rows.find((candidate) => candidate.id === sel.id)
          setVisualStatus(row && row.candidate
            ? `视觉候选：${row.candidate.brand}${row.candidate.category && row.candidate.category !== '未知' ? ' / ' + row.candidate.category : ''} / ${row.candidate.color}（${Math.round(row.candidate.confidence * 100)}%）· ${row.candidate.reason || '无补充依据'}；尚未写入品牌`
            : ((row && row.error) || '模型没有返回候选'))
        } catch (err) {
          setVisualStatus('视觉识别失败：' + String((err && err.message) || err))
        } finally {
          setVisualBusy(false)
        }
      }, [sel && sel.id, visualBusy, visualSetup && visualSetup.preference])

      const confirmVisualCandidate = useCallback(async (brandValue, categoryValue) => {
        if (!sel || visualBusy) return
        setVisualBusy(true); setVisualStatus('确认中…')
        try {
          const input = { id: sel.id, brand: brandValue }
          if (categoryValue && categoryValue !== '未知') input.type = categoryValue
          const res = await fetch('/api/dsh-ziliaoku/visual-brand', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'confirm', input }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          setVisualCandidates((prev) => prev.filter((row) => row.id !== sel.id))
          setVisualStatus(`已人工确认品牌：${brandValue}` + (categoryValue && categoryValue !== '未知' ? ` · 类别：${categoryValue}` : ''))
          const fresh = await load()
          const updated = fresh && fresh.items && fresh.items.find((row) => row.id === sel.id)
          if (updated) setSel(updated)
        } catch (err) {
          setVisualStatus('确认失败：' + String((err && err.message) || err))
        } finally {
          setVisualBusy(false)
        }
      }, [sel && sel.id, visualBusy, load])

      /** 只为「资料来源」里勾选的工作区在仓库里建好目录。 */
      const prepareAllWorkspaces = useCallback(async () => {
        if (kbBusy) return
        setKbBusy('prepare'); setCandStatus('建目录中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/knowledge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'prepare' }),
          })
          const json = await res.json()
          if (!json || typeof json !== 'object') throw new Error('无响应')
          // 宿主在部分工作区失败时仍会给出 count/workspaces/failed，这时要如实报告
          if (json.ok === false && json.count === undefined) {
            throw new Error((json && (json.reason || json.error)) || ('HTTP ' + res.status))
          }
          const failed = Array.isArray(json.failed) ? json.failed : []
          const names = failed.map((f) => (f.workspace || '未命名') + '（' + (f.reason || '原因未知') + '）')
          setCandStatus('已为 ' + (json.count || 0) + ' 个工作区建好目录'
            + (failed.length ? '；失败 ' + failed.length + ' 个：' + names.join('、') : '，全部成功'))
        } catch (err) {
          setCandStatus('建目录失败：' + String((err && err.message) || err))
        } finally {
          setKbBusy('')
        }
      }, [kbBusy])

      /** 记一次返工：现象 + 真实原因，关联到当前成片。 */
      const saveReworkCard = useCallback(async () => {
        const phenomenon = rwPhenomenon.trim()
        const cause = rwCause.trim()
        if (!phenomenon || !cause) { setRwStatus('现象与原因都要填'); return }
        if (kbConfig && !kbConfig.vaultPath) {
          setRwStatus('请先在面板上方配置 Obsidian 仓库路径，再记录返工')
          return
        }
        if (rwBusy) return
        setRwBusy(true); setRwStatus('保存中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/knowledge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'rework',
              input: {
                phenomenon,
                cause,
                project: (sel && sel.workspace) || '',
                brand: (sel && sel.brand) || '',
                stage: '',
                productPath: rwPath.trim(),
                // 按这张成片所属工作区落盘，不依赖宿主进程当前目录
                scope: (sel && sel.workspace) || '',
              },
            }),
          })
          const json = await res.json()
          if (!res.ok || !json || json.ok === false) {
            throw new Error((json && (json.reason || json.error)) || ('HTTP ' + res.status))
          }
          setRwStatus('已记录返工：' + (json.file || ''))
          setRwPhenomenon(''); setRwCause('')
          const fresh = await load()
          if (fresh && Array.isArray(fresh.items) && sel) {
            const updated = fresh.items.find((it) => it.id === sel.id)
            if (updated) setSel(updated)
          }
          // 刚写的卡片可能还没进索引，直接从知识库回读一次
          try {
            const kb = await fetchKnowledge(sel.path)
            setSel((prev) => (prev && sel && prev.id === sel.id ? { ...prev, rework: kb.rework || [] } : prev))
          } catch (_e) {}
        } catch (err) {
          setRwStatus('记录失败：' + String((err && err.message) || err))
        } finally {
          setRwBusy(false)
        }
      }, [rwPhenomenon, rwCause, rwPath, rwBusy, kbConfig, sel, load, fetchKnowledge])

      // 换一张成片时，返工表单回到初始状态，关联路径换成新成片
      useEffect(() => {
        setRwOpen(false)
        setRwPhenomenon('')
        setRwCause('')
        setRwStatus('')
        setRwPath(sel ? sel.path : '')
      }, [sel && sel.id])

      const fetchWorkspaces = useCallback(async (resetSelection) => {
        const res = await fetch('/api/dsh-ziliaoku/workspaces', { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
        setBindData(json)
        if (resetSelection) {
          const ids = new Set((json.workspaces || []).filter((w) => w.bound).map((w) => w.id))
          setBindSelected(ids); setBindSavedIds(ids)
        }
        return json
      }, [])

      const clearCurrentIndex = useCallback(async () => {
        if (clearBusy || busy || bindBusy || localBusy) return
        setClearBusy(true); setClearStatus('正在核对全部索引…')
        const readClearState = async () => {
          const res = await fetch('/api/dsh-ziliaoku/index-clear', { cache: 'no-store' })
          const json = await res.json()
          if (!res.ok || !json.ok) throw new Error(json.error || ('HTTP ' + res.status))
          return json
        }
        try {
          const before = await readClearState()
          if (!before.count) { setClearStatus('索引已经为空，无需清除。'); return }
          if (!window.confirm(`确认清空全部 ${before.count} 条索引？\n包括当前筛选之外和隐藏的记录。\n\n会先备份索引；不删除原图、不改来源设置。之后扫描补录可能重新收录。`)) {
            setClearStatus('已取消，索引未改变。'); return
          }
          setClearStatus('正在备份并清空索引…')
          const res = await fetch('/api/dsh-ziliaoku/index-clear', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ confirmed: true, revision: before.revision }),
          })
          const result = await res.json()
          if (!res.ok || !result.ok) throw new Error(result.error || ('HTTP ' + res.status))
          setSel(null); setFull(false); setPicked(new Set()); setBindData(null)
          const after = await readClearState()
          await load()
          if (after.count !== 0) throw new Error('清空请求已完成，但当前索引又有新记录，请重新检查；请勿直接重试')
          setClearStatus(`已清空 ${result.removed} 条索引；原图及来源设置未变。备份：${result.backupPath || '无需备份（原索引为空）'}`)
        } catch (err) { setClearStatus('清空未完成或未核验：' + String((err && err.message) || err)) }
        finally { setClearBusy(false) }
      }, [clearBusy, busy, bindBusy, localBusy, load])

      const openBindings = useCallback(async () => {
        setBindOpen(true); setBindData(null); setBindSearch(''); setBindBusy(true); setBindStatus('加载工作区…')
        try {
          const json = await fetchWorkspaces(true)
          setBindStatus(json.configured ? '已加载当前绑定，可修改后保存。' : '尚未设置绑定，保存后仅扫描和收录勾选的工作区。')
        } catch (err) { setBindStatus('读取工作区失败：' + String((err && err.message) || err)) }
        finally { setBindBusy(false) }
      }, [fetchWorkspaces])

      const saveBindings = useCallback(async () => {
        if (bindBusy || !bindData) return
        setBindBusy(true); setBindStatus('保存中…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/workspaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workspaceIds: [...bindSelected], revision: bindData.revision }) })
          const json = await res.json()
          if (res.status === 409) {
            await fetchWorkspaces(true)
            setBindStatus('版本已变化，列表已重新加载；请核对后再次点击保存。')
            return
          }
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          const verified = await fetchWorkspaces(true)
          setBindStatus(`已保存绑定 ${verified.boundCount} 工作区，移除 ${json.removed || 0} 条索引；备份：${json.backupPath || '无'}`)
          setSel(null); setPicked(new Set())
          await load()
        } catch (err) { setBindStatus('保存失败：' + String((err && err.message) || err)) }
        finally { setBindBusy(false) }
      }, [bindBusy, bindData, bindSelected, fetchWorkspaces, load])

      const changeLocalFolders = useCallback(async (nextFolders, sourceSnapshot) => {
        const current = sourceSnapshot || bindData
        if (!current || localBusy) return
        setLocalBusy(true); setLocalStatus('正在保存本地文件夹来源…')
        try {
          const res = await fetch('/api/dsh-ziliaoku/folders', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ folders: nextFolders, revision: current.revision }),
          })
          const json = await res.json()
          if (res.status === 409) {
            const fresh = await fetchWorkspaces(true)
            setBindStatus('来源列表已变化，已刷新；请重新检查工作区后重试。')
            throw new Error('来源列表已更新，尚未保存本地文件夹。')
          }
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          const pendingIds = new Set(bindSelected)
          const verified = await fetchWorkspaces(false)
          setBindSelected(pendingIds)
          setLocalStatus(`已保存 ${verified.folders.length} 个本地文件夹；移除 ${json.removed || 0} 条索引${json.backupPath ? '；备份已生成' : ''}`)
          await load()
        } catch (err) { setLocalStatus('保存本地文件夹失败：' + String((err && err.message) || err)) }
        finally { setLocalBusy(false) }
      }, [bindData, localBusy, fetchWorkspaces, load])

      const browseLocalFolder = useCallback(async () => {
        const uiWorkspace = props.ctx && props.ctx.get && props.ctx.get('uiWorkspace')
        if (!uiWorkspace || typeof uiWorkspace.pickDirectory !== 'function') {
          setLocalStatus('当前 DSH 环境不支持浏览本地文件夹。')
          return
        }
        setLocalBusy(true); setLocalStatus('正在打开本地文件夹选择器…')
        try {
          const path = await uiWorkspace.pickDirectory()
          if (!path) { setLocalStatus('已取消，没有更改本地文件夹来源。'); return }
          const current = await fetchWorkspaces(false)
          const folders = current.folders || []
          if (folders.some((folder) => folder.path.toLowerCase() === path.toLowerCase())) {
            setLocalStatus('该本地文件夹已经添加。')
            return
          }
          // Picker result is user-selected; only ask Host to canonicalize and validate.
          const res = await fetch('/api/dsh-ziliaoku/folders', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ folders: [...folders, { path }], revision: current.revision }),
          })
          const json = await res.json()
          if (res.status === 409) {
            await fetchWorkspaces(true)
            setLocalStatus('来源列表已变化，请检查列表后重新添加。')
            return
          }
          if (!res.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + res.status))
          const pendingIds = new Set(bindSelected)
          const verified = await fetchWorkspaces(false)
          setBindSelected(pendingIds)
          setLocalStatus(`已添加本地文件夹：${path}（共 ${verified.folders.length} 个）`)
          await load()
        } catch (err) { setLocalStatus('添加本地文件夹失败：' + String((err && err.message) || err)) }
        finally { setLocalBusy(false) }
      }, [props.ctx, bindData, fetchWorkspaces, load])

      const removeLocalFolder = useCallback(async (folderId) => {
        const current = await fetchWorkspaces(false)
        const folders = (current.folders || []).filter((folder) => folder.id !== folderId)
        await changeLocalFolders(folders, current)
      }, [fetchWorkspaces, changeLocalFolders])

      // Esc 关闭抽屉
      useEffect(() => {
        if (!sel && !full && !trashOpen && !bindOpen) return
        const onKey = (e) => {
          if (e.key !== 'Escape') return
          if (bindOpen) { if (!bindBusy) setBindOpen(false); return }
          if (full) setFull(false)
          else if (trashOpen) setTrashOpen(false)
          else setSel(null)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [sel, full, trashOpen, bindOpen, bindBusy])

      const doScan = useCallback(async () => {
        setBusy('scan')
        try {
          const res = await fetch('/dsh-ziliaoku/scan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '扫描失败')
          if (json.added > 0 || (json.visual && json.visual.ok)) {
            const v = json.visual || {}
            const parts = []
            if (json.added > 0) parts.push(`新增 ${json.added} 条`)
            if (v.ok) parts.push(`画面判定 ${v.finals} 终稿 / ${v.drafts} 过程稿`)
            else if (v.error) parts.push('画面判定未跑：' + v.error)
            showToast('扫描完成：' + (parts.length ? parts.join('，') : '无变化'))
          } else {
            showToast(`扫描完成：没有新文件（已登记 ${json.skipped} 条）`)
          }
          await load()
        } catch (err) {
          showToast('扫描失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, showToast])

      const openPath = useCallback(async (p) => {
        try {
          await navigator.clipboard.writeText(p)
          showToast('路径已复制到剪贴板')
        } catch (_e) {
          showToast(p)
        }
      }, [showToast])

      /** 在资源管理器里定位（宿主 explorer /select）。 */
      const revealPath = useCallback(async (p) => {
        try {
          const res = await fetch('/dsh-ziliaoku/reveal', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: p }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '定位失败')
          showToast('已在资源管理器中定位')
        } catch (err) {
          showToast('定位失败：' + String((err && err.message) || err))
        }
      }, [showToast])

      /** 给一条记录钉死品牌（人工确认后台不再被自动判定改动）。 */
      const confirmBrand = useCallback(async (id, nextBrand) => {
        setBusy('confirm')
        try {
          const res = await fetch('/dsh-ziliaoku/confirm', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ items: [{ id, brand: nextBrand }] }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '确认失败')
          showToast('已确认：' + nextBrand)
          await load()
        } catch (err) {
          showToast('确认失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, showToast])

      /** 把当前选中的图一次性归到某个品牌。 */
      const bulkConfirm = useCallback(async (nextBrand) => {
        const ids = [...picked]
        if (!ids.length) { showToast('先勾选要归类的图'); return }
        setBusy('bulk')
        try {
          const res = await fetch('/dsh-ziliaoku/confirm', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ items: ids.map((id) => ({ id, brand: nextBrand })) }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '批量归类失败')
          showToast('已归类 ' + json.changed + ' 张为「' + nextBrand + '」'
            + (json.missing && json.missing.length ? '，' + json.missing.length + ' 张跳过' : ''))
          setPicked(new Set())
          await load()
        } catch (err) {
          showToast('批量归类失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [picked, load, showToast])

      const togglePick = useCallback((id) => {
        setPicked((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      /** 读回收站批次。 */
      const loadTrash = useCallback(async () => {
        try {
          const res = await fetch('/dsh-ziliaoku/trash', { cache: 'no-store' })
          const json = await res.json()
          setTrash(json && Array.isArray(json.batches) ? json : { batches: [] })
        } catch (err) {
          showToast('读回收站失败：' + String((err && err.message) || err))
        }
      }, [showToast])

      /** 还原一个批次，还原成功的文件会重新登记回索引。 */
      const restoreBatch = useCallback(async (batch) => {
        setBusy('restore')
        try {
          const res = await fetch('/dsh-ziliaoku/restore', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ batch }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '还原失败')
          showToast('已还原 ' + json.restored + ' 个文件，重新登记 ' + json.reindexed + ' 条'
            + (json.failed ? '，' + json.failed + ' 个跳过' : ''))
          await loadTrash()
          await load()
        } catch (err) {
          showToast('还原失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, loadTrash, showToast])

      /** 清理没人引用的缩略图。 */
      const gcThumbs = useCallback(async () => {
        setBusy('gc')
        try {
          const res = await fetch('/dsh-ziliaoku/gc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '清理失败')
          showToast('清掉 ' + json.removed + ' 个无主缩略图，释放 ' + (json.freedMB || 0) + ' MB')
        } catch (err) {
          showToast('清理失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [showToast])

      const removeOne = useCallback(async (id) => {
        try {
          const res = await fetch('/dsh-ziliaoku/remove', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids: [id] }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '移除失败')
          setSel(null)
          showToast('已从索引移除（磁盘文件未动）')
          await load()
        } catch (err) {
          showToast('移除失败：' + String((err && err.message) || err))
        }
      }, [load, showToast])

      /** 删除单条过程稿（移到回收站）。 */
      const purgeOne = useCallback(async (id) => {
        setBusy('purge')
        try {
          const res = await fetch('/dsh-ziliaoku/purge', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids: [id] }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '删除失败')
          setSel(null)
          showToast('已移到回收站，可恢复')
          await load()
        } catch (err) {
          showToast('删除失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [load, showToast])

      /** 删除当前视图里的全部过程稿（需先打开「显示过程稿」）。 */
      const purgeAllDrafts = useCallback(async () => {
        const draftIds = (data.items || []).filter((it) => it.isDraft === true).map((it) => it.id)
        if (!draftIds.length) {
          showToast('当前视图里没有过程稿')
          return
        }
        if (!window.confirm(`要把这 ${draftIds.length} 条过程稿移到回收站吗？\n\n文件不会真的删除，会移到 资料库\\_回收站，可恢复。`)) {
          return
        }
        setBusy('purge')
        try {
          const res = await fetch('/dsh-ziliaoku/purge', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids: draftIds }),
          })
          const json = await res.json()
          if (!json.ok) throw new Error(json.error || '删除失败')
          showToast(`已移到回收站 ${json.moved} 条${json.failed ? `，${json.failed} 条失败` : ''}（右上角「回收站」可还原）`)
          await load()
          if (trashOpen) await loadTrash()
        } catch (err) {
          showToast('删除失败：' + String((err && err.message) || err))
        } finally {
          setBusy('')
        }
      }, [data.items, load, showToast])

      const brands = useMemo(() => {
        const m = data.brands || {}
        return Object.keys(m).sort((a, b) => m[b] - m[a])
      }, [data.brands])

      // 以前这里 slice(0, 14)：第 15 种类型直接看不见，也没有「更多」。
      // 类型本来就不多（目前 6 种），全列出来更实在。
      const [showAllTypes, setShowAllTypes] = useState(false)
      const types = useMemo(() => {
        const m = data.types || {}
        return Object.keys(m).sort((a, b) => m[b] - m[a])
      }, [data.types])
      const TYPE_COLLAPSE = 12
      const shownTypes = showAllTypes ? types : types.slice(0, TYPE_COLLAPSE)

      const items = data.items || []
      const total = data.total || 0

      return h('div', { className: 'zl-root' },
        h('div', { className: 'zl-wrap' },
          /* ---------- 头部 ---------- */
          h('div', { className: 'zl-head' },
            h('h1', null, t('panel.title')),
            tab === 'library'
              ? h('span', { className: 'zl-count' },
                  total === 0
                    ? '还没有产物入库'
                    : showDrafts
                      ? `全部 ${total} 条`
                      : `${data.count} 条终版${data.drafts > 0 ? `（另有 ${data.drafts} 条过程稿已隐藏）` : ''}`)
              : null,
            h('div', { className: 'sp' }),
            tab === 'library'
              ? h(React.Fragment, null,
                  h('button', {
                    className: 'zl-btn' + (showDrafts ? ' pri' : ''),
                    onClick: () => setShowDrafts(!showDrafts),
                    title: showDrafts ? '只看终版' : '把过程稿、版本稿也显示出来',
                  }, showDrafts ? '隐藏过程稿' : '显示过程稿'),
                  showDrafts && (data.items || []).some((it) => it.isDraft === true)
                    ? h('button', {
                        className: 'zl-btn danger',
                        disabled: busy === 'purge',
                        onClick: purgeAllDrafts,
                        title: '把当前视图里的过程稿移到回收站（可恢复）',
                      }, busy === 'purge' ? '删除中…' : '删除过程稿')
                    : null,
                  h('button', {
                    className: 'zl-btn',
                    onClick: () => { setQLive(''); setQ(''); setBrand(''); setType(''); setRange('all') },
                    title: '只清空搜索、品牌、类型和时间筛选，不动索引',
                  }, '重置筛选'),
                  onlyReview && items.length > 0
                    ? h('button', {
                        className: 'zl-btn',
                        onClick: () => {
                          const pageIds = items.slice(0, shown).map((it) => it.id)
                          const allPicked = pageIds.every((id) => picked.has(id))
                          setPicked(allPicked ? new Set() : new Set(pageIds))
                        },
                        title: '选中当前已加载的全部',
                      }, items.slice(0, shown).every((it) => picked.has(it.id)) ? '取消全选' : '全选')
                    : null,
                  (data.review || 0) > 0 || onlyReview
                    ? h('button', {
                        className: 'zl-btn' + (onlyReview ? ' pri' : ''),
                        onClick: () => setOnlyReview(!onlyReview),
                        title: '品牌只从路径推出来、没在文件名里写明的图，逐张确认',
                        style: onlyReview ? null : { borderColor: 'var(--zl-warn)', color: 'var(--zl-warn)' },
                      }, onlyReview ? '退出确认' : '待确认品牌 ' + (data.review || 0))
                    : null,
                  h('button', {
                    className: 'zl-btn',
                    onClick: () => { setTrashOpen(true); loadTrash() },
                    title: '看回收站里删过的过程稿，可还原',
                  }, '回收站'))
              : null,
            h('button', {
              className: 'zl-btn pri',
              disabled: busy === 'scan',
              onClick: doScan,
              title: '扫描各工作区成品目录，补录历史文件',
            },
              busy === 'scan' ? h('span', { className: 'zl-scanning' }) : null,
              busy === 'scan' ? '扫描中…' : '扫描补录')
          ),

          /* ---------- 标签页：资料库 / 设置 ---------- */
          h('div', { className: 'zl-tabs', role: 'tablist', 'aria-label': '资料库面板' },
            h('button', {
              className: 'zl-tab' + (tab === 'library' ? ' on' : ''),
              role: 'tab',
              'aria-selected': tab === 'library',
              'aria-controls': 'zl-library-panel',
              onClick: () => switchTab('library'),
              title: '检索与浏览已收录的产物',
            }, t('tab.library'), total > 0 ? h('span', { className: 'n' }, String(total)) : null),
            h('button', {
              className: 'zl-tab' + (tab === 'settings' ? ' on' : ''),
              role: 'tab',
              'aria-selected': tab === 'settings',
              'aria-controls': 'zl-settings-panel',
              onClick: () => switchTab('settings'),
              title: '资料来源、Obsidian 仓库、规则与维护',
            }, t('tab.settings'))
          ),

          /* ---------- 资料来源：置于筛选与产物列表之前 ---------- */
          tab === 'settings'
            ? h('div', { id: 'zl-settings-panel', role: 'tabpanel', 'aria-label': '设置内容' },
                  h('section', { className: 'zl-bind-section', 'aria-label': '工作区与扫描' },
            h('div', { className: 'zl-bind-section-head' },
              h('strong', null, '资料来源'),
              h('span', { className: 'hint' }, '勾选要纳入资料库的 DSH 工作区；扫描补录仅读取这些工作区的成品目录。'),
              h('button', {
                className: 'zl-btn',
                onClick: () => setSourceOpen(!sourceOpen),
                'aria-expanded': sourceOpen,
                'aria-label': sourceOpen ? '收起资料来源' : '展开资料来源',
              }, sourceOpen ? '收起资料来源' : '展开资料来源'),
              h('button', { className: 'zl-btn danger', disabled: clearBusy || !!busy || bindBusy || localBusy, onClick: clearCurrentIndex }, clearBusy ? '清空中…' : '一键清空索引')),
            sourceOpen ? h('div', null,
            h('div', { className: 'zl-bind-status', role: 'status', 'aria-label': '清空索引状态' }, clearStatus),
            h('div', { className: 'zl-bind-row', style: { alignItems: 'center' } },
              h('span', { className: 'info' },
                h('span', { className: 'name' }, 'DSH 工作区'),
                h('span', { className: 'path', style: { display: 'block' } },
                  bindData ? `${bindSelected.size} 个已选 · ${bindData.workspaces.filter((w) => bindSelected.has(w.id)).reduce((n, w) => n + (w.indexed || 0), 0)} 条已入库` : '还未加载绑定状态；展开后读取工作区列表')),
              h('button', { className: 'zl-btn', onClick: bindOpen ? () => { if (!bindBusy) setBindOpen(false) } : openBindings, disabled: bindBusy, 'aria-expanded': bindOpen }, bindOpen ? '收起' : '勾选 DSH 工作区')),
            h('div', { className: 'zl-bind-row', style: { alignItems: 'center' } },
              h('span', { className: 'info' },
                h('span', { className: 'name' }, '本地文件夹'),
                h('span', { className: 'path', style: { display: 'block' } }, bindData ? `${(bindData.folders || []).length} 个已添加` : '浏览并添加任意本地目录作为扫描来源')),
              h('button', { className: 'zl-btn', disabled: localBusy, onClick: browseLocalFolder }, localBusy ? '处理中…' : '浏览本地文件夹')),
            h('div', { className: 'zl-bind-status zl-local-status', role: 'status', style: { padding: '4px 14px' } }, localStatus),
            bindData && (bindData.folders || []).length > 0
              ? h('div', { className: 'zl-bind-list' }, (bindData.folders || []).map((folder) =>
                  h('div', { className: 'zl-bind-row', key: folder.id },
                    h('span', { className: 'info' },
                      h('span', { className: 'name' }, folder.name, ' · 已入库 ', folder.indexed || 0, ' 条'),
                      h('span', { className: 'path', style: { display: 'block' } }, folder.path),
                      !folder.available ? h('span', { style: { color: 'var(--zl-warn)' } }, folder.reason || '本地目录不可用') : null),
                    h('button', { className: 'zl-btn danger', disabled: localBusy || !bindData, onClick: () => removeLocalFolder(folder.id) }, '移除'))))
              : bindData ? h('div', { className: 'zl-bind-note' }, '还没有添加本地文件夹。点击「浏览本地文件夹」选择。') : null,
            bindOpen
              ? h('div', { className: 'zl-bind-accordion', role: 'region', 'aria-label': '工作区选择' },
                  h('div', { className: 'zl-dh' },
                    h('span', { className: 't' }, '选择要纳入资料库的 DSH 工作区'),
                    h('button', { className: 'zl-btn', disabled: bindBusy, onClick: () => setBindOpen(false), 'aria-label': '取消工作区绑定' }, '取消'),
                    h('button', { className: 'zl-btn pri', disabled: bindBusy || !bindData || bindStatus === '加载工作区…', onClick: saveBindings }, bindBusy ? (bindData ? '保存中…' : '加载中…') : '保存')
                  ),
                  h('div', { className: 'zl-bind-status', role: 'status', style: { padding: '8px 14px' } }, bindStatus),
                  bindData && !bindData.configured
                    ? h('div', { className: 'zl-bind-note' }, '尚未设置绑定，保存后仅扫描和收录勾选的工作区。') : null,
                  h('div', { style: { display: 'flex', gap: 8, padding: '4px 14px' } },
                    h('input', { value: bindSearch, placeholder: '搜索工作区名称或路径…', 'aria-label': '搜索工作区', onChange: (e) => setBindSearch(e.target.value), style: { flex: 1, minWidth: 0, padding: 7, borderRadius: 7, border: '1px solid var(--zl-border)', background: 'var(--zl-surface)', color: 'var(--zl-text)' } }),
                    h('button', { className: 'zl-btn', disabled: bindBusy, onClick: () => setBindSelected((prev) => { const n = new Set(prev); (bindData.workspaces || []).filter((w) => w.available).forEach((w) => n.add(w.id)); return n }) }, '全选可用'),
                    h('button', { className: 'zl-btn', disabled: bindBusy, onClick: () => setBindSelected(new Set()) }, '清空')
                  ),
                  h('div', { className: 'zl-bind-list' },
                    (bindData && bindData.workspaces || []).filter((w) => (String(w.name || '') + ' ' + String(w.path || '')).toLowerCase().includes(bindSearch.trim().toLowerCase())).map((w) =>
                      h('label', { className: 'zl-bind-row', key: w.id },
                        h('input', { type: 'checkbox', checked: bindSelected.has(w.id), disabled: bindBusy || !w.available, 'aria-label': `绑定工作区 ${w.name || w.id}`, onChange: (e) => setBindSelected((prev) => { const n = new Set(prev); if (e.target.checked) n.add(w.id); else n.delete(w.id); return n }) }),
                        h('span', { className: 'info' },
                          h('span', { className: 'name' }, w.name || w.id, ' · 已入库 ', w.indexed || 0, ' 条'),
                          h('span', { className: 'path', style: { display: 'block' } }, w.path),
                          !w.available ? h('span', { style: { color: 'var(--zl-warn)' } }, w.reason || '工作区不可用') : null,
                          !w.registered ? h('span', { style: { color: 'var(--zl-warn)' } }, ' 工作区未注册') : null
                        )
                      )
                    )
                  ),
                  h('div', { className: 'zl-bind-note' },
                    '尚未保存。取消或按 Esc 不会保存；搜索不会改变隐藏项的勾选。',
                    h('br'),
                    `尚未保存；预计将从索引移除 ${(bindData && bindData.workspaces || []).filter((w) => bindSavedIds.has(w.id) && !bindSelected.has(w.id)).reduce((n, w) => n + (w.indexed || 0), 0)} 条；原图不移动、不删除。`
                  )
                )
              : null
            ) : h('div', { className: 'zl-bind-note' }, `资料来源已收起：${bindSelected.size} 个工作区、${(bindData && bindData.folders || []).length} 个本地文件夹已选。点「展开资料来源」可继续编辑。`)
                  ),
                  h('section', { className: 'zl-kb', 'aria-label': 'Obsidian 仓库设置' },
                    h('div', { className: 'zl-kb-head' },
                      h('strong', null, 'Obsidian 仓库'),
                      h('span', { className: 'hint' }, '返工卡片、候选规则与正式规则都写进这里；没配仓库路径时记不了返工。'),
                      h('button', { className: 'zl-btn', onClick: () => setKbAdvanced(!kbAdvanced), 'aria-expanded': kbAdvanced },
                        kbAdvanced ? '收起次要设置' : '次要设置')),
                    h('div', { className: 'zl-kb-row' },
                      h('span', { className: 'lbl' }, '仓库路径'),
                      h('input', { type: 'text', value: vaultPath, placeholder: '例如 D:\\Obsidian\\我的仓库',
                        'aria-label': 'Obsidian 仓库绝对路径', onChange: (e) => setVaultPath(e.target.value) }),
                      h('button', { className: 'zl-btn', disabled: kbBusy === 'browse', onClick: browseVault, title: '在本机里选一个 Obsidian 仓库目录' },
                        kbBusy === 'browse' ? '选择中…' : '浏览本机'),
                      h('button', { className: 'zl-btn pri', disabled: kbBusy === 'config', onClick: saveKnowledgeConfig },
                        kbBusy === 'config' ? '保存中…' : '保存')),
                    kbAdvanced ? h('div', { className: 'zl-kb-accordion' },
                      [['返工卡片目录', reworkDir, setReworkDir, '02_高价值/返工卡片'],
                        ['候选规则目录', candidateDir, setCandidateDir, '02_高价值'],
                        ['正式规则目录', rulesDir, setRulesDir, '03_模板库'],
                        ['产出账本目录', ledgerDir, setLedgerDir, '04_产出索引']].map(([label, value, setter, placeholder]) =>
                        h('div', { className: 'zl-kb-row', key: label },
                          h('span', { className: 'lbl' }, label),
                          h('input', { type: 'text', value, placeholder, 'aria-label': label, onChange: (e) => setter(e.target.value) }))),
                      h('div', { className: 'zl-kb-row' },
                        h('span', { className: 'lbl' }, '汇总阈值'),
                        h('input', { type: 'number', min: '1', step: '1', value: threshold, 'aria-label': '汇总阈值', onChange: (e) => setThreshold(e.target.value) }),
                        h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '同类原因攒够这么多条才列为候选规则')))
                      : null,
                    h('div', { className: 'zl-kb-status', role: 'status', 'aria-label': '知识库设置状态' }, kbStatus)),
                  h('section', { className: 'zl-kb', 'aria-label': '识图模型一键配置' },
                    h('div', { className: 'zl-kb-head' },
                      h('strong', null, '识图模型一键配置'),
                      h('button', { className: 'zl-btn', disabled: !!modelBusy, onClick: checkVisualSetup }, modelBusy ? '检测中…' : '重新检测')),
                    h('div', { className: 'zl-kb-status', role: 'status', 'aria-label': '识图配置状态' },
                      visualSetup
                        ? (visualSetup.ready
                            ? (visualSetup.recommended === 'agent'
                                ? `已可用：当前 Agent 图片模型（${visualSetup.agent.model || ''}）。现在可在图片详情里点「识别」。注意：Agent 识别会占用模型额度。`
                                : visualSetup.recommended === 'ocr'
                                  ? `已可用：OCR 文字识别（PP-OCRv4${visualSetup.ocr && visualSetup.ocr.bundled ? ' · 插件内置运行时' : ''}）。可在图片详情里点「识别」，读取海报文字匹配品牌/类别；无文字时退回颜色弱线索。必须人工确认。`
                                  : '已可用：颜色规则（弱线索：按主色猜品牌，蓝→住德、橙→世家、紫/粉→爱屿）。可在图片详情里点「识别」，人物肤色等可能误判，必须人工确认。')
                            : (visualSetup.hint || '尚未配置识图能力'))
                        : '未检测（点「重新检测」或进入设置页自动检测）'),
                    h('div', { className: 'zl-frow', role: 'group', 'aria-label': '识图引擎选择' },
                      h('span', { className: 'lbl' }, '识图引擎'),
                      [['auto', '自动（免费优先）'], ['ocr', 'OCR 文字识别'], ['rule', '颜色规则'], ['agent', 'Agent 图片模型（云端计费）']].map(([id, label]) => {
                        const pref = (visualSetup && visualSetup.preference) || 'auto'
                        const readyFor = id === 'auto' ? true : !!(visualSetup && visualSetup[id] && visualSetup[id].ready)
                        return h('button', {
                          key: id,
                          className: 'zl-chip' + (pref === id ? ' on' : ''),
                          // 引擎可自由切换；未就绪时仍允许选择，由状态行/识别错误说明原因。
                          disabled: !!modelBusy,
                          'aria-pressed': pref === id,
                          title: (id === 'agent' ? '云端模型，会消耗模型额度；必须手动选择并再次确认' : (id === 'auto' ? '自动在本机免费引擎中选择：OCR → 颜色规则，绝不自动调用云端 Agent' : ''))
                            + (id !== 'auto' && !readyFor ? '（当前未就绪，选择后点识别会提示缺什么）' : ''),
                          onClick: () => switchVisualEngine(id),
                        }, label + (id !== 'auto' && !readyFor ? '（未就绪）' : ''))
                      })),
                    h('div', { className: 'zl-kb-note' },
                      '自动模式只在本机免费引擎里选：PP-OCRv4 文字识别 → 颜色规则；绝不自动调用云端 Agent。要使用 Agent 图片模型必须手动点选上面「Agent 图片模型（云端计费）」并确认，每次识别还会再提示一次扣费风险。'),
                    visualSetup && visualSetup.ocr && !visualSetup.ocr.ready
                      ? h('div', { className: 'zl-kb-row' },
                          h('button', { className: 'zl-btn pri', disabled: !!modelBusy, onClick: installOcrRuntime }, modelBusy === 'ocr' ? 'OCR 运行时安装中…' : '一键安装 OCR 运行时'),
                          h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '安装到插件自己的数据目录（不改系统 Python）；含约 250 MB 运行时依赖，首次安装可能较慢，装好后自动变为可用'))
                      : null,
                    modelStatus ? h('div', { className: 'zl-kb-status', role: 'status', 'aria-label': '识图操作状态' }, modelStatus) : null),
                  h('section', { className: 'zl-kb', 'aria-label': '维护缓存' },
                    h('div', { className: 'zl-kb-head' }, h('strong', null, '维护'),
                      h('span', { className: 'hint' }, '低频操作放在这里；只动缓存，不删原图、不改索引内容。')),
                    h('div', { className: 'zl-kb-row' },
                      h('span', { className: 'lbl' }, '缩略图缓存'),
                      h('button', { className: 'zl-btn', disabled: busy === 'gc', onClick: gcThumbs },
                        busy === 'gc' ? '清理中…' : '清缩略图缓存'),
                      h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '只删缓存图；原图和索引不动'))))
              : null,

          /* ---------- 筛选 ---------- */
          tab === 'library'
            ? h('div', { className: 'zl-filters', id: 'zl-library-panel', role: 'tabpanel', 'aria-label': '资料库内容' },
            h('div', { className: 'zl-frow' },
              h('div', { className: 'zl-search' },
                h('svg', { viewBox: '0 0 24 24', fill: 'none' },
                  h('circle', { cx: 10.5, cy: 10.5, r: 6.5, stroke: 'currentColor', strokeWidth: 2 }),
                  h('path', { d: 'M15.5 15.5L21 21', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' })),
                h('input', {
                  value: qLive,
                  placeholder: '搜标题、文件名、品牌、类型、备注…',
                  onChange: (e) => setQLive(e.target.value),
                }),
                qLive ? h('button', {
                  className: 'clr',
                  onClick: () => { setQLive(''); setQ('') },
                  title: '清空',
                }, '×') : null
              ),
              h('div', { className: 'zl-frow', style: { marginLeft: 'auto' } },
                [['7', '近 7 天'], ['30', '近 30 天'], ['90', '近 90 天'], ['all', '全部时间']].map(([k, label]) =>
                  h('button', {
                    key: k,
                    className: 'zl-chip' + (range === k ? ' on' : ''),
                    onClick: () => setRange(k),
                  }, label))
              )
            ),

            brands.length > 1 || (brands.length === 1 && brands[0] !== '其他')
              ? h('div', { className: 'zl-frow' },
                  h('span', { className: 'lbl' }, '品牌'),
                  h('button', {
                    className: 'zl-chip' + (brand === '' ? ' on' : ''),
                    onClick: () => setBrand(''),
                  }, '全部'),
                  brands.map((b) =>
                    h('button', {
                      key: b,
                      className: 'zl-chip' + (brand === b ? ' on' : ''),
                      onClick: () => setBrand(brand === b ? '' : b),
                    }, b, h('span', { className: 'n' }, data.brands[b])))
                )
              : null,

            types.length > 0
              ? h('div', { className: 'zl-frow' },
                  h('span', { className: 'lbl' }, '类型'),
                  h('button', {
                    className: 'zl-chip' + (type === '' ? ' on' : ''),
                    onClick: () => setType(''),
                  }, '全部'),
                  shownTypes.map((tp) =>
                    h('button', {
                      key: tp,
                      className: 'zl-chip' + (type === tp ? ' on' : ''),
                      onClick: () => setType(type === tp ? '' : tp),
                    }, tp, h('span', { className: 'n' }, data.types[tp]))),
                  types.length > TYPE_COLLAPSE
                    ? h('button', {
                        className: 'zl-chip',
                        onClick: () => setShowAllTypes(!showAllTypes),
                }, showAllTypes ? '收起' : ('还有 ' + (types.length - TYPE_COLLAPSE) + ' 种'))
                : null
              )
            : null
            )
            : null,

          /* ---------- 候选规则与正式规则 ---------- */
          tab === 'settings'
            ? h('section', { className: 'zl-kb', 'aria-label': '候选规则与正式规则' },
            h('div', { className: 'zl-kb-head' },
              h('strong', null, '候选规则'),
              h('span', { className: 'hint' }, '同类返工原因攒够阈值后列为候选；勾选并升级才成为正式规则。'),
              h('button', {
                className: 'zl-btn',
                disabled: kbBusy === 'summarize',
                onClick: summarizeRework,
                title: '按真实原因归类返工卡片，攒够阈值的列为候选',
              }, kbBusy === 'summarize' ? '汇总中…' : '汇总返工卡片'),
              h('button', {
                className: 'zl-btn pri',
                disabled: kbBusy === 'promote',
                onClick: promoteCandidates,
                title: '把勾选的候选写进正式规则库',
              }, kbBusy === 'promote' ? '升级中…' : '升级为正式规则'),
              h('button', {
                className: 'zl-btn',
                disabled: kbBusy === 'prepare',
                onClick: prepareAllWorkspaces,
                title: '只为「资料来源」里勾选的工作区在仓库里建好返工卡片、候选规则、正式规则、账本目录',
              }, kbBusy === 'prepare' ? '建目录中…' : '为已选工作区建目录')
            ),
            h('div', { className: 'zl-kb-row' },
              h('span', { className: 'lbl' }, '汇总阈值'),
              h('input', {
                type: 'number', min: '1', step: '1', value: candThreshold,
                'aria-label': '候选规则汇总阈值',
                onChange: (e) => setCandThreshold(e.target.value),
              }),
              h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '同类原因攒够这么多条才列为候选规则')
            ),
            h('div', { className: 'zl-kb-row' },
              h('span', { className: 'lbl' }, '工作区'),
              h('input', {
                type: 'text', value: candScope,
                placeholder: '留空＝自动',
                'aria-label': '候选规则作用的工作区',
                onChange: (e) => setCandScope(e.target.value),
              }),
              h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '汇总与升级针对哪个工作区；留空按宿主当前目录推断')
            ),
            h('div', { className: 'zl-kb-status', role: 'status', 'aria-label': '候选规则状态' }, candStatus),
            candidates.length
              ? h('div', { className: 'zl-kb-cands' }, candidates.map((c) =>
                  h('label', { className: 'zl-kb-cand', key: c.cause },
                    h('input', {
                      type: 'checkbox',
                      checked: candPicked.has(c.cause),
                      'aria-label': '勾选候选规则：' + c.cause,
                      onChange: (e) => setCandPicked((prev) => {
                        const n = new Set(prev)
                        if (e.target.checked) n.add(c.cause); else n.delete(c.cause)
                        return n
                      }),
                    }),
                    h('span', { className: 'txt' },
                      '(' + (c.count || 0) + ' 条) ' + c.cause,
                      (c.examples || []).length
                        ? h('div', { className: 'c' }, '例：'
                          + c.examples.map((ex) => ex.phenomenon).filter(Boolean).slice(0, 2).join('；'))
                        : null)
                  )
                ))
              : h('div', { className: 'zl-kb-note' }, '还没有候选规则：先点「汇总返工卡片」，把返工原因归类。'),
            h('div', { className: 'zl-kb-sec' }, '正式规则（全局）'),
            (rules.global || []).length
              ? h('ul', { className: 'zl-kb-rules' }, rules.global.map((r, i) => h('li', { key: 'g' + i }, r)))
              : h('div', { className: 'zl-kb-note' }, '暂无全局规则。'),
            h('div', { className: 'zl-kb-sec' }, '正式规则（当前工作区：' + (rules.scopeName || '未分组') + '）'),
            (rules.scope || []).length
              ? h('ul', { className: 'zl-kb-rules' }, rules.scope.map((r, i) => h('li', { key: 's' + i }, r)))
              : h('div', { className: 'zl-kb-note' }, '暂无本工作区规则。'),
            h('div', { className: 'zl-kb-note' }, '这些规则每次制作前会自动给 AI；候选不等于规则，只有勾选升级后才生效。'),
            )
            : null,

          /* ---------- 维护：低频操作 ---------- */
          tab === 'settings'
            ? h('section', { className: 'zl-kb', 'aria-label': '维护' },
                h('div', { className: 'zl-kb-head' },
                  h('strong', null, '维护'),
                  h('span', { className: 'hint' }, '低频操作放在这里；只动缓存，不删原图、不改索引内容。')),
                h('div', { className: 'zl-kb-row' },
                  h('span', { className: 'lbl' }, '缩略图缓存'),
                  h('button', {
                    className: 'zl-btn',
                    disabled: busy === 'gc',
                    onClick: gcThumbs,
                    title: '清理已不在索引里的缩略图缓存',
                  }, busy === 'gc' ? '清理中…' : '清缩略图缓存'),
                  h('span', { className: 'lbl', style: { flex: '1 1 auto' } }, '只删缓存图；原图和索引不动'))
              )
            : null,

          /* ---------- 主体 ---------- */
          tab === 'library'
            ? (loading && items.length === 0
            ? h('div', { className: 'zl-empty' }, '正在读取索引…')
            : error
              ? h('div', { className: 'zl-empty' },
                  h('b', null, '读取失败'),
                  error,
                  h('div', { style: { marginTop: 12 } },
                    h('button', { className: 'zl-btn', onClick: load }, '重试')))
              : items.length === 0
                ? h('div', { className: 'zl-empty' },
                    h('b', null, onlyReview ? '没有待确认的了' : (total === 0 ? '资料库还是空的' : '没有符合条件的产物')),
                    onlyReview
                      ? '所有图片的品牌都有文件名或目录作依据了。'
                      : (total === 0
                          ? '点右上角「扫描补录」把各工作区成品目录里的历史文件收进来，'
                          : '换个筛选条件试试，或者点「重置」看全部。'),
                    total === 0 ? '或者让 AI 定稿时直接登记（ziliao_archive）。' : null)
                : h('div', null,
                    h('div', { className: 'zl-grid' },
                    items.slice(0, shown).map((it) => {
                      const isImg = IMG_EXT.test(it.ext || it.file || '')
                      const isDoc = !isImg && DOC_EXT_RE.test(it.ext || it.file || '')
                      return h('div', {
                        key: it.id,
                        className: 'zl-card' + (sel && sel.id === it.id ? ' on' : '')
                          + (picked.has(it.id) ? ' picked' : ''),
                        onClick: () => setSel(it),
                        title: it.file,
                      },
                        h('div', { className: 'zl-thumb' },
                          // 待归类视图里，左上角给一个勾选框：点它只选中，不打开抽屉
                          onlyReview
                            ? h('button', {
                                className: 'pick' + (picked.has(it.id) ? ' on' : ''),
                                title: picked.has(it.id) ? '取消选中' : '选中，稍后批量归类',
                                onClick: (e) => { e.stopPropagation(); togglePick(it.id) },
                              },
                                h('svg', { viewBox: '0 0 16 16', fill: 'none' },
                                  h('path', {
                                    d: 'M2.5 8.5l3.5 3.5 7-7.5',
                                    stroke: 'currentColor', strokeWidth: 2.2,
                                    strokeLinecap: 'round', strokeLinejoin: 'round',
                                  })))
                            : null,
                          isImg
                            ? h('img', {
                                src: thumbUrl(it.path, 360),
                                loading: 'lazy',
                                decoding: 'async',
                                alt: it.title,
                                onError: (e) => {
                                  const el = e.currentTarget
                                  // 缩略图失败（如目标机器没 Python/Pillow）时回退原图，
                                  // 让浏览器自己解码显示，而不是留一个灰块。原图也失败才用占位符。
                                  if (el.dataset && el.dataset.thumbFallback === '1') {
                                    el.style.display = 'none'
                                    const ph = el.parentElement.querySelector('.ph')
                                    if (ph) ph.style.display = ''
                                    return
                                  }
                                  if (el.dataset) el.dataset.thumbFallback = '1'
                                  el.src = fileUrl(it.path)
                                },
                              })
                            : null,
                          h('div', { className: 'ph' + (isDoc ? ' doc' : ''), style: isImg ? { display: 'none' } : null },
                            extLabel(it.ext)),
                          // 文档角标显示所属工作区，第二角标显示文件类型；图片显示品牌。
                          h('span', { className: 'badge' }, isDoc ? (it.workspace || it.type || '文档') : (it.brand || '其他')),
                          isDoc ? h('span', { className: 'badge', style: { left: 'auto', right: 6, top: 30 } }, it.type || extLabel(it.ext)) : null,
                          it.isDraft
                            ? h('span', { className: 'badge draft', style: { left: 'auto', right: 6 } }, '过程稿')
                            : (it.brandConfirmed !== true && (it.brandSource === 'path' || it.brandSource === 'workspace' || !it.brandSource)
                                ? h('span', { className: 'badge draft', style: { left: 'auto', right: 6, background: 'rgba(180,83,9,.86)' } }, '待确认')
                                : null)
                        ),
                        h('div', { className: 'zl-meta' },
                          h('div', { className: 'zl-title', style: it.isDraft ? { opacity: .68 } : null }, it.title),
                          h('div', { className: 'zl-sub' },
                            h('span', null, fmtDate(it.date)),
                            h('span', { className: 'zl-tag' }, it.type || '其他')
                          )
                        )
                      )
                    })
                    ),
                    items.length > shown
                      ? h('div', { className: 'zl-more' },
                          h('div', { ref: loadMoreRef, className: 'zl-load-sentinel', 'aria-hidden': 'true' }),
                          h('button', {
                            className: 'zl-btn',
                            onClick: () => setShown(shown + PAGE_SIZE),
                          }, `加载更多（还有 ${items.length - shown} 条）`))
                      : null
                  )
              )
            : null,
        ),

        /* ---------- 详情抽屉 ---------- */
        sel
          ? h(React.Fragment, null,
              // 遮罩：点空白处也能收回
              h('div', { className: 'zl-mask', onClick: () => { setFull(false); setSel(null) } }),
              h('div', { className: 'zl-drawer', onClick: (e) => e.stopPropagation() },
              h('div', { className: 'zl-dh' },
                h('span', { className: 't' }, sel.title),
                h('button', {
                  className: 'zl-btn zl-collapse',
                  onClick: () => { setFull(false); setSel(null) },
                  title: '收起详情（Esc）',
                  'aria-label': '收起详情',
                }, '收起 ›')
              ),
              h('div', { className: 'zl-db' },
                h('div', { className: 'zl-preview' + (DOC_EXT_RE.test(sel.ext || sel.file || '') ? ' doc' : '') },
                  IMG_EXT.test(sel.ext || sel.file || '')
                    ? h('img', {
                        src: thumbUrl(sel.path, 720),
                        alt: sel.title,
                        onClick: () => { setFullOriginal(false); setFull(true) },
                        style: { cursor: 'zoom-in' },
                        title: '点一下看高清图（再看原图）',
                        onError: (e) => {
                          const el = e.currentTarget
                          if (el.dataset && el.dataset.thumbFallback === '1') return
                          if (el.dataset) el.dataset.thumbFallback = '1'
                          el.src = fileUrl(sel.path)
                        },
                      })
                    : DOC_EXT_RE.test(sel.ext || sel.file || '')
                      // 文档：直接给正文，不走图片预览
                      ? (docText && docText.loading
                          ? h('div', { className: 'ph' },
                              LEGACY_DOC_RE.test(sel.ext || sel.file || '')
                                ? '正在转换并读取正文…（老格式要先转一遍，可能要十几秒）'
                                : '正在读取正文…')
                          : docText && docText.error
                            ? h('div', { className: 'ph' }, '读取失败：' + docText.error)
                            : h('pre', { className: 'zl-doctext' }, (docText && docText.text) || '（正文为空）'))
                      : h('div', { className: 'ph' },
                          extLabel(sel.ext) + ' 文件',
                          h('br'),
                          '这类文件不提供图片预览')
                ),
                DOC_EXT_RE.test(sel.ext || sel.file || '')
                  ? h('div', { className: 'zl-docnote' },
                      '正文只读' + (docText && docText.truncated ? '（已截断）' : '')
                      + (docText && docText.converted ? '（老格式已自动转换）' : '')
                      + '：md / txt / docx / xlsx / pptx / doc / xls / ppt')
                  : null,
                // 文档没有品牌，不弹「请确认品牌」
                !DOC_EXT_RE.test(sel.ext || sel.file || '') &&
                sel.brandConfirmed !== true && (sel.brandSource === 'path' || sel.brandSource === 'workspace' || !sel.brandSource)
                  ? h('div', {
                      style: {
                        border: '1px solid var(--zl-warn)', borderRadius: 8,
                        padding: '10px 12px', marginBottom: 14,
                        background: 'rgba(247,144,9,.06)',
                      },
                    },
                      h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4, color: 'var(--zl-warn)' } },
                        '这张图的品牌是推出来的，请确认'),
                      h('div', { className: 'zl-sub', style: { marginBottom: 8 } },
                        sel.brandSource === 'path'
                          ? '依据：所在目录名含品牌词，文件名本身没写。'
                          : '依据：只靠工作区名推断。'),
                      h('div', { className: 'zl-frow' },
                        ['爱屿', '世家', '住德', '其他'].map((b) =>
                          h('button', {
                            key: b,
                            className: 'zl-chip' + (sel.brand === b ? ' on' : ''),
                            disabled: busy === 'confirm',
                            onClick: () => confirmBrand(sel.id, b),
                          }, b))
                      )
                    )
                  : null,
                h('dl', { className: 'zl-kv' },
                  h('dt', null, '日期'), h('dd', null, fmtDate(sel.date)),
                  h('dt', null, '状态'), h('dd', null, sel.isDraft ? '过程稿（默认隐藏）' : '终版'),
                  h('dt', null, '品牌'),
                  h('dd', null,
                    sel.brand || '其他',
                    sel.brandConfirmed === true
                      ? h('span', { className: 'zl-tag', style: { marginLeft: 6 } }, '已确认')
                      : (sel.brandSource === 'filename' || sel.brandSource === 'asset-dir'
                          ? h('span', { className: 'zl-tag', style: { marginLeft: 6 } }, '文件名写明')
                          : null)),
                  h('dt', null, '类型'), h('dd', null, sel.type || '其他'),
                  sel.visualTime ? h('dt', null, '出图时间') : null,
                  sel.visualTime
                    ? h('dd', null,
                        String(sel.visualTime).replace('T', ' ').slice(0, 16),
                        sel.timeFrom === 'filename' ? '（取自文件名）' : '（取自文件时间）')
                    : null,
                  sel.topicSize > 1 ? h('dt', null, '同主题') : null,
                  sel.topicSize > 1
                    ? h('dd', null, `${sel.topicSize} 个版本，本张为${sel.isDraft ? '过程稿' : '最后画面'}`)
                    : null,
                  h('dt', null, '工作区'), h('dd', null, sel.workspace || '—'),
                  h('dt', null, '大小'), h('dd', null, fmtSize(sel.size) || '—'),
                  sel.note ? h('dt', null, '备注') : null,
                  sel.note ? h('dd', null, sel.note) : null,
                  (sel.tags || []).length ? h('dt', null, '标签') : null,
                  (sel.tags || []).length
                    ? h('dd', null, sel.tags.map((tg) => h('span', {
                        key: tg,
                        className: 'zl-tag',
                        style: { marginRight: 5 },
                      }, tg)))
                    : null,
                  h('dt', null, '路径'),
                  h('dd', { className: 'path' }, sel.path)
                ),
                !DOC_EXT_RE.test(sel.ext || sel.file || '') && sel.brandConfirmed !== true
                  ? h('div', { className: 'zl-sub-block', style: { border: '1px solid var(--zl-border)', borderRadius: 8, padding: 10 } },
                      h('div', { className: 't' }, '识图候选识别（需你确认）'),
                      h('div', { className: 'empty', style: { marginBottom: 8 } }, '把当前图片交给已配置的识图能力（自动免费优先：OCR 文字识别 → 颜色弱线索；Agent 图片模型需手动选择）；只生成候选，不自动改品牌/类别。'),
                      h('button', { className: 'zl-btn', disabled: visualBusy, onClick: classifySelectedVisual }, visualBusy ? '识别中…' : '调用视觉模型识别'),
                      visualStatus ? h('div', { className: 'zl-bind-status', role: 'status', style: { marginTop: 6 } }, visualStatus) : null,
                      (visualCandidates || []).filter((row) => row.id === sel.id && row.candidate).map((row) =>
                        h('div', { key: 'visual-' + row.id, style: { marginTop: 8 } },
                          h('div', null, `建议：${row.candidate.brand}`
                            + (row.candidate.category && row.candidate.category !== '未知' ? ` / ${row.candidate.category}` : '')
                            + ` / ${row.candidate.color} · ${Math.round(row.candidate.confidence * 100)}%`
                            + (row.candidate.engine === 'rule' ? ' · 颜色规则（弱线索）' : row.candidate.engine === 'agent' ? ' · Agent 图片模型' : row.candidate.engine === 'ocr' ? ' · OCR 文字识别' : '')),
                          row.candidate.reason ? h('div', { className: 'zl-sub' }, row.candidate.reason) : null,
                          h('div', { className: 'zl-frow', style: { marginTop: 6 } }, ['爱屿', '世家', '住德', '其他'].map((candidateBrand) => {
                            const suffix = row.candidate.category && row.candidate.category !== '未知' ? ' · ' + row.candidate.category : ''
                            return h('button', { key: candidateBrand, className: 'zl-chip', disabled: visualBusy, onClick: () => confirmVisualCandidate(candidateBrand, row.candidate.category) },
                              '确认 ' + candidateBrand + suffix)
                          })))))
                  : null,
                /* 返工记录：这张改过几次、每次错在哪 */
                h('div', { className: 'zl-sub-block' },
                  h('div', { className: 't' }, '返工记录'),
                  (sel.rework || []).length
                    ? (sel.rework || []).map((rw, i) =>
                        h('div', { className: 'zl-rw', key: 'rw' + i },
                          h('div', { className: 'd' }, fmtDate(rw.date) + (rw.scope ? ' · ' + rw.scope : '')),
                          h('div', { className: 'p' }, rw.phenomenon || '（现象未填）'),
                          h('div', { className: 'c' }, '原因：' + (rw.cause || '（原因未填）'))))
                    : h('div', { className: 'empty' }, '无返工记录')
                ),
                /* 改稿史：同主题的其他版本 */
                h('div', { className: 'zl-sub-block' },
                  h('div', { className: 't' }, '改稿史'),
                  (sel.versions || []).length
                    ? (sel.versions || []).map((v, i) =>
                        h('div', { className: 'zl-ver', key: 'v' + i },
                          IMG_EXT.test(v.file || '')
                            ? h('img', {
                                src: thumbUrl(v.path, 360),
                                loading: 'lazy',
                                decoding: 'async',
                                alt: v.title || v.file || '',
                                onError: (e) => { e.currentTarget.style.visibility = 'hidden' },
                              })
                            : null,
                          h('div', { className: 'info' },
                            h('div', { className: 'name' }, v.file || v.title || '—'),
                            h('div', { className: 'c' }, fmtDate(v.date) + (v.isDraft ? ' · 过程稿' : ' · 终版')),
                            h('div', { className: 'c' }, v.path))))
                    : h('div', { className: 'empty' }, '同主题只有这一版')
                ),
                /* 记一次返工 */
                rwOpen
                  ? h('div', { className: 'zl-sub-block' },
                      h('div', { className: 't' }, '记一次返工'),
                      h('div', { className: 'zl-form' },
                        h('div', null,
                          h('label', { htmlFor: 'zl-rw-ph' }, '现象'),
                          h('textarea', {
                            id: 'zl-rw-ph',
                            value: rwPhenomenon,
                            placeholder: '看到什么：哪一行、哪一块、哪张图',
                            onChange: (e) => setRwPhenomenon(e.target.value),
                          })),
                        h('div', null,
                          h('label', { htmlFor: 'zl-rw-cause' }, '原因'),
                          h('textarea', {
                            id: 'zl-rw-cause',
                            value: rwCause,
                            placeholder: '真实原因，不是「没注意」',
                            onChange: (e) => setRwCause(e.target.value),
                          })),
                        h('div', null,
                          h('label', { htmlFor: 'zl-rw-path' }, '关联成品路径'),
                          h('input', {
                            id: 'zl-rw-path',
                            type: 'text',
                            value: rwPath,
                            onChange: (e) => setRwPath(e.target.value),
                          })),
                        h('div', { className: 'zl-kb-status', role: 'status' }, rwStatus),
                        h('div', { className: 'row' },
                          h('button', {
                            className: 'zl-btn pri',
                            disabled: rwBusy,
                            onClick: saveReworkCard,
                          }, rwBusy ? '保存中…' : '保存'),
                          h('button', {
                            className: 'zl-btn',
                            onClick: () => { setRwOpen(false); setRwStatus('') },
                          }, '取消'))
                      ))
                  : null
              ),
              h('div', { className: 'zl-df' },
                h('button', { className: 'zl-btn pri', onClick: () => revealPath(sel.path) }, '打开位置'),
                h('button', { className: 'zl-btn', onClick: () => openPath(sel.path) }, '复制路径'),
                h('button', {
                  className: 'zl-btn' + (rwOpen ? ' pri' : ''),
                  onClick: () => setRwOpen(!rwOpen),
                  title: '把这次返工的现象与真实原因记进 Obsidian 仓库',
                }, rwOpen ? '收起返工表单' : '记一次返工'),
                sel.isDraft
                  ? h('button', {
                      className: 'zl-btn danger',
                      onClick: () => purgeOne(sel.id),
                      title: '移到回收站（可恢复）',
                    }, '删除此过程稿')
                  : null,
                h('button', { className: 'zl-btn', onClick: () => removeOne(sel.id) }, '从索引移除')
              )
            )
            )
          : null,

        /* ---------- 原图查看 ---------- */
        full && sel
          ? h('div', { className: 'zl-full', onClick: () => setFull(false) },
              h('img', {
                src: fullOriginal ? fileUrl(sel.path) : thumbUrl(sel.path, 1280),
                alt: sel.title,
                onClick: (e) => e.stopPropagation(),
                onError: (e) => {
                  const el = e.currentTarget
                  if (fullOriginal || (el.dataset && el.dataset.thumbFallback === '1')) return
                  if (el.dataset) el.dataset.thumbFallback = '1'
                  el.src = fileUrl(sel.path)
                },
              }),
              !fullOriginal && IMG_EXT.test(sel.ext || sel.file || '')
                ? h('button', {
                    className: 'zl-full-origin',
                    onClick: (e) => { e.stopPropagation(); setFullOriginal(true) },
                    title: '加载原图（大图可能较慢）',
                  }, '看原图')
                : null,
              h('button', {
                className: 'zl-full-close',
                onClick: () => setFull(false),
                title: '关闭（Esc）',
              }, '✕')
            )
          : null,

        /* ---------- 回收站 ---------- */
        trashOpen
          ? h(React.Fragment, null,
              h('div', {
                className: 'zl-mask',
                onClick: () => setTrashOpen(false),
              }),
              h('div', { className: 'zl-drawer', onClick: (e) => e.stopPropagation() },
                h('div', { className: 'zl-dh' },
                  h('span', { className: 't' }, '回收站'),
                  h('button', {
                    className: 'zl-btn zl-collapse',
                    onClick: () => setTrashOpen(false),
                    title: '收起（Esc）',
                  }, '收起 ›')
                ),
                h('div', { className: 'zl-db' },
                  (trash.batches || []).length === 0
                    ? h('div', { className: 'zl-empty' },
                        h('b', null, '回收站是空的'),
                        '删掉的草稿会进这里，随时可以还原。')
                    : h('div', null,
                        h('div', { className: 'zl-kv', style: { marginBottom: 10 } },
                          h('dt', null, '说明'),
                          h('dd', null, '文件在 资料库\_回收站 下，还原会搬回原工作区并重新登记。')
                        ),
                        (trash.batches || []).map((b) =>
                          h('div', {
                            key: b.batch,
                            style: {
                              border: '1px solid var(--zl-border)',
                              borderRadius: 8,
                              padding: '10px 12px',
                              marginBottom: 8,
                            },
                          },
                            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } },
                              String(b.batch).replace('T', ' ').slice(0, 19)),
                            h('div', { className: 'zl-sub', style: { marginBottom: 8 } },
                              h('span', null, b.count + ' 个文件'),
                              h('span', { className: 'zl-tag' }, fmtSize(b.bytes) || '—')
                            ),
                            h('button', {
                              className: 'zl-btn',
                              disabled: busy === 'restore',
                              onClick: () => restoreBatch(b.batch),
                            }, busy === 'restore' ? '还原中…' : '还原这一批')
                          )
                        )
                      )
                )
              )
            )
          : null,

        /* ---------- 批量归类操作条 ---------- */
        onlyReview && picked.size > 0
          ? h('div', { className: 'zl-bulk' },
              h('span', { className: 'n' }, '已选 ' + picked.size + ' 张，归为：'),
              ['爱屿', '世家', '住德', '其他'].map((b) =>
                h('button', {
                  key: b,
                  className: 'zl-btn' + (b === '爱屿' ? ' pri' : ''),
                  disabled: busy === 'bulk',
                  onClick: () => bulkConfirm(b),
                }, b)),
              h('button', {
                className: 'zl-btn',
                onClick: () => setPicked(new Set()),
                title: '取消全部选中',
              }, '清空'))
          : null,

        toast ? h('div', { className: 'zl-toast' }, toast) : null
      )
    }

    /* ============================ 图标 ============================ */
    function ZiliaoIcon() {
      return h('svg', {
        viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      },
        h('rect', { x: 1.6, y: 3.2, width: 12.8, height: 9.6, rx: 2, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('circle', { cx: 5.6, cy: 6.6, r: 1.15, fill: 'currentColor' }),
        h('path', { d: 'M2.2 11.2l3.3-3.1 2.6 2.4 2.4-2.1 3.3 2.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })
      )
    }

    const zh = { 'panel.title': '资料库', 'tab.library': '资料库', 'tab.settings': '设置' }
    const en = { 'panel.title': 'Library', 'tab.library': 'Library', 'tab.settings': 'Settings' }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const sync = () => {
            document.documentElement.dataset.zlTheme = hostIsDark() ? 'dark' : 'light'
          }
          sync()
          const observer = new MutationObserver(sync)
          try {
            observer.observe(document.documentElement, {
              attributes: true,
              attributeFilter: ['class', 'style', 'data-theme', 'data-dsw-theme', 'data-color-scheme'],
            })
            observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] })
          } catch (_e) {}
          const timer = setInterval(sync, 2000)
          return () => {
            observer.disconnect()
            clearInterval(timer)
            delete document.documentElement.dataset.zlTheme
          }
        }, 'dsh-ziliaoku: follow host theme')

        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.dataset.plugin = 'dsh-ziliaoku'
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, 'dsh-ziliaoku: styles')

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-ziliaoku: dictionaries')
        const t = ctx.locale.bind(NS)
        const slots = ctx.get('slots')
        if (!slots) return

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 45,
            label: () => t('panel.title'),
            locale: NS,
          }, ZiliaoIcon))

        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ t, ctx }),
          }, Ziliao)
        })
      },
    }
  },
})
