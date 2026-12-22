/**
 * 返工记录与规则库（宿主侧）。
 *
 * 真源：用户配置的 Obsidian 仓库（vaultPath）。仓库绝对路径只来自配置，
 * 不写死任何盘符；工作区从宿主工作区注册表动态取得，识别不到才退回目录名。
 *
 * 三类内容：
 *   返工卡片   02_高价值/返工卡片/<工作区>/*.md   现象 + 真实原因
 *   候选规则   02_高价值/<工作区>/候选规则清单.md    同类原因攒够阈值后列出
 *   正式规则   03_模板库/<工作区>/规则.md           人工确认后升级，注入系统提示
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'

const DEFAULTS = {
  vaultPath: '',
  reworkDir: '02_高价值/返工卡片',
  candidateDir: '02_高价值',
  rulesDir: '03_模板库',
  ledgerDir: '04_产出索引',
  summarizeThreshold: 5,
}

/** 目录名安全化：Windows 文件名禁用字符统一替换。 */
function safeName(value) {
  return String(value ?? '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim()
}

/** 统一成仓库内相对路径（正斜杠）。 */
function rel(value) {
  return String(value ?? '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/** YAML frontmatter 一律双引号，避免冒号与换行破坏结构。 */
function yamlScalar(value) {
  return JSON.stringify(String(value ?? ''))
}

/** Markdown 表格单元格：转义竖线、压平换行。 */
function tableCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
}

function today() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function stamp() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${today()}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/**
 * 返工记录与规则库。
 *
 * 配置存在插件自己的数据目录里（knowledge.json），不依赖 DSH 的 Config 表单：
 * 这样本包以 link 方式安装时也不需要额外依赖，配置项由面板编辑，读一次即生效。
 *
 * @param options.root 插件数据目录（index.json 同级）
 * @param options.listWorkspaces 列出宿主已注册工作区 [{ id, path, title }]
 * @param options.logger 日志出口，可缺省
 */
export function createKnowledge(options) {
  const root = String(options.root || '')
  const configFile = join(root, 'knowledge.json')
  const listWorkspaces = options.listWorkspaces || (() => [])
  const logger = options.logger || null

  function readConfigFile() {
    try {
      const raw = JSON.parse(readFileSync(configFile, 'utf8'))
      return raw && typeof raw === 'object' ? raw : {}
    } catch { return {} }
  }

  /** 原子写：先写临时文件再改名，避免半截文件。 */
  function writeConfigFile(patch) {
    const next = { ...readConfigFile(), ...patch }
    try {
      mkdirSync(root, { recursive: true })
      const tmp = `${configFile}.tmp`
      writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      renameSync(tmp, configFile)
    } catch (error) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn('dsh-ziliaoku: 无法保存知识库配置：%s', error && error.message)
      }
    }
    return next
  }

  function config() {
    const raw = readConfigFile()
    const merged = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS)) {
      const value = raw[key]
      if (value !== undefined && value !== null && value !== '') merged[key] = value
    }
    if (typeof merged.summarizeThreshold !== 'number' || !Number.isFinite(merged.summarizeThreshold)) {
      merged.summarizeThreshold = DEFAULTS.summarizeThreshold
    }
    return merged
  }

  /** 保存配置（面板调用）。只接受已知字段。 */
  function saveConfig(patch) {
    const allowed = ['vaultPath', 'reworkDir', 'candidateDir', 'rulesDir', 'ledgerDir', 'summarizeThreshold']
    const clean = {}
    for (const key of allowed) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, key) && patch[key] !== undefined && patch[key] !== null) {
        clean[key] = patch[key]
      }
    }
    if (typeof clean.summarizeThreshold !== 'number' || !Number.isFinite(clean.summarizeThreshold)) {
      delete clean.summarizeThreshold
    }
    writeConfigFile(clean)
    return { ok: true, config: config() }
  }

  function vaultRoot(cfg) {
    const root = String(cfg.vaultPath || '').trim()
    if (!root) return ''
    return resolve(root)
  }

  /** 仓库内绝对路径；越出仓库直接拒绝。 */
  function inside(root, target) {
    const abs = resolve(root, rel(target))
    const relToRoot = relative(root, abs)
    if (relToRoot.startsWith('..') || isAbsolute(relToRoot)) {
      throw new Error(`路径越出仓库：${target}`)
    }
    return abs
  }

  /**
   * 作用域名：优先匹配注册表里最贴切的工作区路径，
   * 会话落在工作区子目录时也归到该工作区本身。
   */
  function scopeName(cwd) {
    const target = cwd ? resolve(cwd) : ''
    if (target) {
      let best = ''
      for (const ws of listWorkspaces()) {
        if (!ws || !ws.path) continue
        const owned = resolve(ws.path)
        if (target === owned || target.startsWith(owned + '\\') || target.startsWith(owned + '/')) {
          if (owned.length > best.length) best = owned
        }
      }
      if (best) return safeName(basename(best)) || '未分组'
    }
    return safeName(basename(target || process.cwd())) || '未分组'
  }

  /** 目录类相对路径：加一层工作区。 */
  function scopeDir(cfg, base, scope) {
    return `${rel(base)}/${scope}`
  }

  /** 文件类相对路径：工作区插在父目录与文件名之间。 */
  function scopeFile(cfg, base, scope) {
    const normalized = rel(base)
    const index = normalized.lastIndexOf('/')
    return index < 0
      ? `${scope}/${normalized}`
      : `${normalized.slice(0, index)}/${scope}/${normalized.slice(index + 1)}`
  }

  function reworkDirOf(cfg, scope) { return scopeDir(cfg, cfg.reworkDir, scope) }
  function candidateFileOf(cfg, scope) { return scopeFile(cfg, `${cfg.candidateDir}/候选规则清单.md`, scope) }
  function rulesFileOf(cfg, scope) { return scopeFile(cfg, `${cfg.rulesDir}/规则.md`, scope) }
  function ledgerFileOf(cfg, scope) { return scopeFile(cfg, `${cfg.ledgerDir}/账本.md`, scope) }

  function missingVault() {
    return { ok: false, code: 'VAULT_PATH_MISSING', reason: '请先在插件设置里配置 Obsidian 仓库路径（vaultPath）' }
  }

  /**
   * 解析作用域名：显式传入优先（面板按卡片所属工作区传），
   * 否则按会话目录推导。显式值必须是安全的单层目录名：含路径分隔符时无效，
   * 由调用方报错，不做静默替换（否则用户以为自己写进了 A 目录）。
   */
  function resolveScope(explicit, cwd) {
    const given = String(explicit ?? '').trim()
    if (given) {
      if (given.includes('/') || given.includes('\\')) return ''
      const safe = safeName(given)
      if (!safe || safe === '.' || safe === '..') return ''
      return safe
    }
    return scopeName(cwd)
  }

  /** 显式作用域非法时的统一返回。 */
  function badScope(explicit) {
    return {
      ok: false,
      code: 'SCOPE_INVALID',
      reason: `工作区名不合法：${explicit}（只能是单层目录名，不含路径分隔符）`,
    }
  }

  function ensureDir(root, target) {
    const abs = inside(root, target)
    mkdirSync(abs, { recursive: true })
    return abs
  }

  /** 为一个作用域名准备三处目录。 */
  function ensureScopeDirs(cfg, scope) {
    const root = vaultRoot(cfg)
    if (!root) return undefined
    ensureDir(root, reworkDirOf(cfg, scope))
    ensureDir(root, `${rel(cfg.candidateDir)}/${scope}`)
    ensureDir(root, `${rel(cfg.rulesDir)}/${scope}`)
    ensureDir(root, `${rel(cfg.ledgerDir)}/${scope}`)
    return scope
  }

  /**
   * 为指定的工作区建好目录。
   * @param workspaces 可选。传入时只给这些工作区建（面板走「资料来源」勾选列表）；
   *                   不传时退回列表全部（工具/自测的默认行为）。
   */
  function prepareWorkspaces(selected) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return { ok: false, reason: missingVault().reason }
    const workspaces = []
    const failed = []
    const sources = Array.isArray(selected) ? selected : listWorkspaces()
    for (const ws of sources) {
      if (!ws || !ws.path) continue
      const scope = safeName(basename(resolve(ws.path)))
      if (!scope) continue
      try {
        ensureScopeDirs(cfg, scope)
        workspaces.push(scope)
      } catch (error) {
        failed.push({ workspace: scope, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    return {
      ok: failed.length === 0,
      count: workspaces.length,
      workspaces,
      failed,
      note: workspaces.length === 0 ? '宿主没有已注册的工作区' : undefined,
    }
  }

  /**
   * 写一张返工卡片。
   * 现象与原因必须由调用方给出，插件不猜。
   */
  function writeReworkCard(input) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return missingVault()
    const phenomenon = String(input.phenomenon ?? '').trim()
    const cause = String(input.cause ?? '').trim()
    if (!phenomenon || !cause) {
      return { ok: false, code: 'FIELDS_REQUIRED', reason: '现象与真实原因必须由用户在面板或对话里填写，不能为空' }
    }
    const scope = resolveScope(input.scope, input.cwd)
      if (!scope && String(input.scope ?? '').trim()) return badScope(input.scope)
    const dir = ensureDir(root, reworkDirOf(cfg, scope))
    const date = today()
    const project = String(input.project ?? '').trim() || '未命名项目'
    const issue = safeName(phenomenon).slice(0, 16)
    const file = `${date}-${safeName(project)}-${issue}.md`
    const abs = resolve(dir, file)
    if (existsSync(abs)) {
      return { ok: false, skipped: true, reason: '同名卡片已存在，未覆盖', file: `${reworkDirOf(cfg, scope)}/${file}`, scope }
    }
    const body = [
      '---',
      '类型: 返工卡片',
      `日期: ${date}`,
      `项目: ${yamlScalar(project)}`,
      `品牌: ${yamlScalar(input.brand ?? '')}`,
      `环节: ${yamlScalar(input.stage ?? '')}`,
      `成品路径: ${yamlScalar(input.productPath ?? '')}`,
      '状态: 待攒同类',
      '---',
      '',
      `# ${tableCell(project)} - ${issue}`,
      '',
      '## 现象',
      phenomenon,
      '',
      '## 原因',
      cause,
      '',
      '## 规则候选',
      '',
    ].join('\n')
    writeFileSync(abs, body, 'utf8')
    return { ok: true, file: `${reworkDirOf(cfg, scope)}/${file}`, scope }
  }

  /** 列出某工作区的返工卡片（读 frontmatter 与正文）。 */
  function listReworkCards(scope) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return []
    const dirAbs = inside(root, reworkDirOf(cfg, scope))
    if (!existsSync(dirAbs)) return []
    let names = []
    try { names = readdirSync(dirAbs) } catch { return [] }
    const cards = []
    for (const name of names) {
      if (!name.endsWith('.md') || name.startsWith('_')) continue
      let text = ''
      try { text = readFileSync(resolve(dirAbs, name), 'utf8') } catch { continue }
      const field = (key) => {
        const m = text.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'))
        return m ? m[1].trim().replace(/^"|"$/g, '') : ''
      }
      const section = (key) => {
        const m = text.match(new RegExp(`## ${key}\\s*\\n([\\s\\S]*?)(?:\\n## |\\n---|$)`))
        return m ? m[1].trim() : ''
      }
      cards.push({
        file: `${reworkDirOf(cfg, scope)}/${name}`,
        name,
        date: field('日期'),
        project: field('项目'),
        brand: field('品牌'),
        stage: field('环节'),
        productPath: field('成品路径'),
        phenomenon: section('现象'),
        cause: section('原因'),
      })
    }
    return cards
  }

  /** 按原因分组，写候选规则清单，返回达到阈值的候选。 */
  function summarizeRework(input) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return missingVault()
    const scope = resolveScope(input.scope, input.cwd)
      if (!scope && String(input.scope ?? '').trim()) return badScope(input.scope)
    const threshold = Number(input.threshold ?? cfg.summarizeThreshold) || cfg.summarizeThreshold
    const cards = listReworkCards(scope)
    const groups = new Map()
    for (const card of cards) {
      const key = card.cause.replace(/\s+/g, ' ').trim().slice(0, 40) || '（原因未填）'
      const list = groups.get(key) || []
      list.push(card)
      groups.set(key, list)
    }
    const candidates = [...groups.entries()]
      .filter(([, list]) => list.length >= threshold)
      .map(([cause, list]) => ({
        cause,
        count: list.length,
        cards: list.map((c) => c.name),
        examples: list.slice(0, 3).map((c) => ({ phenomenon: c.phenomenon, productPath: c.productPath })),
      }))
    const file = candidateFileOf(cfg, scope)
    const abs = ensureDir(root, rel(file).split('/').slice(0, -1).join('/'))
    let doc = existsSync(resolve(root, file))
      ? readFileSync(resolve(root, file), 'utf8')
      : '# 候选规则清单\n\n> 候选不等于规则，需人工确认后才进 03_模板库。\n\n'
    // 标题必须唯一：同一秒内连续汇总两次时，后一次不能被当成重复而丢掉。
    let heading = `## 汇总 ${stamp()}`
    let seq = 2
    while (doc.includes(heading)) {
      heading = `## 汇总 ${stamp()} (${seq})`
      seq++
    }
    const block = [
      '',
      heading,
      '',
      candidates.length
        ? candidates.map((c) => `- [ ] (${c.count} 条) ${c.cause} ｜ 来源：${c.cards.join(', ')}`).join('\n')
        : '暂无达到阈值的同类卡片。',
      '',
    ].join('\n')
    doc += block
    writeFileSync(resolve(root, file), doc, 'utf8')
    return { ok: true, scope, cards: cards.length, candidates, file }
  }

  /**
   * 把确认过的候选升级为正式规则，写进 03_模板库。
   * 只有显式传入的条目才会写入，不自动升级。
   */
  function promoteRules(input) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return missingVault()
    const scope = resolveScope(input.scope, input.cwd)
      if (!scope && String(input.scope ?? '').trim()) return badScope(input.scope)
    const rules = Array.isArray(input.rules) ? input.rules.map(String).map((s) => s.trim()).filter(Boolean) : []
    if (!rules.length) {
      return { ok: false, code: 'RULES_REQUIRED', reason: '请先确认要升级的规则条目' }
    }
    const file = rulesFileOf(cfg, scope)
    const dir = rel(file).split('/').slice(0, -1).join('/')
    ensureDir(root, dir)
    const abs = resolve(root, file)
    const header = `# 正式规则 · ${scope}\n\n> 人工确认过的规则，制作前必须遵守。\n\n`
    let doc = existsSync(abs) ? readFileSync(abs, 'utf8') : header
    const existing = new Set(doc.split('\n').map((l) => l.trim()).filter(Boolean))
    const added = []
    for (const rule of rules) {
      const line = `- ${rule}`
      if (existing.has(line)) continue
      doc += `${line}\n`
      added.push(rule)
    }
    writeFileSync(abs, doc, 'utf8')
    return { ok: true, scope, file, added }
  }

  /** 读正式规则：全局 + 当前工作区。 */
  function readRules(scope) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return { global: [], scope: [], scopeName: scope }
    const read = (file) => {
      try {
        const abs = resolve(root, file)
        if (!existsSync(abs)) return []
        return readFileSync(abs, 'utf8')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.startsWith('- '))
          .map((l) => l.slice(2).trim())
      } catch { return [] }
    }
    const globalFile = rel(`${cfg.rulesDir}/全局.md`)
    const scopeFile = rulesFileOf(cfg, scope)
    return {
      global: read(globalFile),
      scope: read(scopeFile),
      scopeName: scope,
    }
  }

  /** 导出产出账本到 Obsidian（真源仍是资料库索引，这里只出人可读副本）。 */
  function exportLedger(input) {
    const cfg = config()
    const root = vaultRoot(cfg)
    if (!root) return missingVault()
    const scope = resolveScope(input.scope, input.cwd)
      if (!scope && String(input.scope ?? '').trim()) return badScope(input.scope)
    const rows = Array.isArray(input.rows) ? input.rows : []
    const file = ledgerFileOf(cfg, scope)
    ensureDir(root, rel(file).split('/').slice(0, -1).join('/'))
    const header = '# 产出索引 · 账本\n\n| 日期 | 品牌 | 类型 | 成品路径 | 资料库标题 |\n|---|---|---|---|---|\n'
    const body = rows
      .map((r) => `| ${tableCell(r.date)} | ${tableCell(r.brand)} | ${tableCell(r.type)} | ${tableCell(r.path)} | ${tableCell(r.title)} |`)
      .join('\n')
    writeFileSync(resolve(root, file), header + body + '\n', 'utf8')
    return { ok: true, scope, file, count: rows.length }
  }

  /** 查某产物路径关联的返工记录（供资料库面板把原因挂到卡片上）。 */
  function findReworkByProduct(productPath) {
    const target = String(productPath || '').replace(/\\/g, '/')
    if (!target) return []
    const found = []
    for (const scope of scopes()) {
      for (const card of listReworkCards(scope)) {
        if (card.productPath && card.productPath.replace(/\\/g, '/') === target) {
          found.push({ ...card, scope })
        }
      }
    }
    return found
  }

  /** 全部工作区的作用域名（含注册表与已建目录）。 */
  function scopes() {
    const cfg = config()
    const names = new Set()
    for (const ws of listWorkspaces()) {
      if (!ws || !ws.path) continue
      const scope = safeName(basename(resolve(ws.path)))
      if (scope) names.add(scope)
    }
    const root = vaultRoot(cfg)
    if (root) {
      for (const base of [cfg.reworkDir, cfg.candidateDir, cfg.rulesDir]) {
        const dirAbs = inside(root, rel(base))
        if (!existsSync(dirAbs)) continue
        try {
          for (const name of readdirSync(dirAbs)) {
            const abs = resolve(dirAbs, name)
            try {
              if (!statSync(abs).isDirectory() || readdirSync(abs).length === 0) continue
            } catch { continue }
            names.add(name)
          }
        } catch {}
      }
    }
    return [...names]
  }

  return {
    config,
    saveConfig,
    scopeName,
    scopes,
    ensureScopeDirs,
    prepareWorkspaces,
    writeReworkCard,
    listReworkCards,
    summarizeRework,
    promoteRules,
    readRules,
    exportLedger,
    findReworkByProduct,
  }
}
