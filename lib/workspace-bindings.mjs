import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { resolve, relative, isAbsolute, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const pathKey = (p) => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }
const contains = (root, file) => { const r = relative(pathKey(root), pathKey(file)); return r === '' || (!r.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && r !== '..' && !isAbsolute(r)) }
const canonical = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

/** Registry is injected by the host. No guessed disk directories become DSH workspaces. */
export function createWorkspaceBindings({ root, listRegistered, readIndex, writeIndex }) {
  const configFile = join(root, 'workspace-bindings.json')
  function readConfig() {
    if (!existsSync(configFile)) return null
    const c = JSON.parse(readFileSync(configFile, 'utf8'))
    if (c.version !== 1 || !Array.isArray(c.bindings) || c.bindings.some((x) => !x.id || !x.name || typeof x.path !== 'string') || (c.folders !== undefined && (!Array.isArray(c.folders) || c.folders.some((x) => typeof x.id !== 'string' || typeof x.path !== 'string' || !isAbsolute(x.path))))) throw new Error('工作区绑定配置损坏，请从备份恢复')
    return c
  }
  function snapshot() {
    const config = readConfig()
    const registered = listRegistered()
    if (!Array.isArray(registered)) throw new Error('宿主工作区列表不可用')
    const items = readIndex().items
    const folderRows = (config?.folders || []).map((f) => {
      let available = false
      try { available = existsSync(f.path) && statSync(f.path).isDirectory() } catch {}
      return { id: f.id, name: f.name || f.path.split(/[\\/]/).filter(Boolean).pop() || f.path, path: f.path, registered: false, available, bound: true, indexed: items.filter((it) => contains(f.path, it.path)).length, kind: 'folder', reason: available ? '' : '本地目录不存在或不可用' }
    })
    const rows = registered.map((w) => ({ id: String(w.id), name: String(w.name), path: resolve(w.path), registered: true }))
    if (rows.some((w) => !w.id || !w.name || !w.path)) throw new Error('宿主工作区信息不完整')
    if (new Set(rows.map((w) => w.id)).size !== rows.length) throw new Error('宿主工作区 ID 重复')
    // Keep removed workspaces visible so users can deliberately detach their old records.
    for (const b of config?.bindings || []) if (!rows.some((w) => w.id === b.id)) rows.push({ ...b, registered: false })
    for (const it of items) {
      if (owner(it, rows)) continue
      const name = String(it.workspace || '未标注工作区')
      const id = 'legacy:' + digest(name).slice(0, 20)
      if (!rows.some((w) => w.id === id)) rows.push({ id, name, path: '', registered: false })
    }
    for (const w of rows) {
      try { w.available = w.registered && existsSync(w.path) && statSync(w.path).isDirectory() } catch { w.available = false }
      w.bound = config ? config.bindings.some((b) => b.id === w.id) : w.registered && w.available
      w.indexed = items.filter((it) => owner(it, rows)?.id === w.id).length
      if (!w.registered) w.reason = '工作区已不在宿主列表中，仅保留历史索引'
      else if (!w.available) w.reason = '工作区目录不存在或不可用'
    }
    rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id))
    return { ok: true, configured: !!config, revision: digest({ config, rows, folders: folderRows, items }), boundCount: rows.filter((w) => w.bound).length + folderRows.filter((f) => f.available).length, workspaces: rows, folders: folderRows }
  }
  function owner(it, rows) {
    const byPath = rows.filter((w) => w.path && it.path && contains(w.path, it.path)).sort((a, b) => b.path.length - a.path.length)
    if (byPath.length) return byPath[0]
    return rows.find((w) => !w.path && w.name === String(it.workspace || '未标注工作区'))
  }
  function access(file, { allowLegacy = false } = {}) {
    const config = readConfig()
    const s = snapshot()
    const normalized = canonical(file)
    const folder = s.folders.find((f) => f.available && contains(canonical(f.path), normalized))
    if (folder) {
      if (!contains(canonical(folder.path), normalized)) return { ok: false, configured: true, error: '文件真实路径位于已选本地文件夹之外' }
      return { ok: true, configured: !!config, workspace: { ...folder, registered: false, kind: 'folder' } }
    }
    const w = owner({ path: file }, s.workspaces.filter((r) => r.registered))
    const admitted = w && w.available && (config ? w.bound : w.registered)
    if (!admitted) {
      // Preserve legacy preview roots only until the owner saves an explicit binding list.
      return !config && allowLegacy ? { ok: true, configured: false } : {
        ok: false, configured: !!config,
        error: '文件不属于已绑定且可用的工作区，请先在「工作区绑定」中绑定来源',
      }
    }
    // Prevent a symlink inside a bound workspace from admitting an outside file.
    if (!contains(canonical(w.path), canonical(file))) return { ok: false, configured: true, error: '文件真实路径位于绑定工作区之外' }
    return { ok: true, configured: !!config, workspace: w }
  }
  function saveFolders(payload) {
    const current = snapshot()
    if (!payload || payload.revision !== current.revision) return { ok: false, conflict: true, error: '来源列表已变化，请重新加载后再保存' }
    if (!Array.isArray(payload.folders)) return { ok: false, error: 'folders 必须是数组' }
    const previous = readConfig()
    const seen = new Set()
    const folders = []
    for (const entry of payload.folders) {
      if (!entry || typeof entry.path !== 'string' || !isAbsolute(entry.path)) return { ok: false, error: '本地文件夹必须是绝对路径' }
      let path
      try {
        path = canonical(entry.path)
        if (!existsSync(path) || !statSync(path).isDirectory()) return { ok: false, error: '本地文件夹不可用：' + path }
      } catch (error) { return { ok: false, error: '读取本地文件夹失败：' + error.message } }
      const key = pathKey(path)
      if (seen.has(key)) return { ok: false, error: '本地文件夹重复：' + path }
      seen.add(key)
      const id = 'folder:' + digest(key).slice(0, 24)
      folders.push({ id, path, name: String(entry.name || path.split(/[\\/]/).filter(Boolean).pop() || path) })
    }
    const oldFolders = current.folders || []
    const keep = new Set(folders.map((f) => f.id))
    const removedFolders = new Set(oldFolders.filter((f) => !keep.has(f.id)).map((f) => f.id))
    const all = readIndex().items
    const removed = all.filter((it) => {
      const source = oldFolders.find((f) => it.sourceFolderId === f.id || contains(f.path, it.path))
      return !!source && removedFolders.has(source.id)
    })
    const removedSet = new Set(removed)
    const kept = all.filter((it) => !removedSet.has(it))
    const config = { version: 1, bindings: previous?.bindings || [], folders, updatedAt: new Date().toISOString() }
    const backupPath = join(root, 'binding-backups', new Date().toISOString().replace(/[:.]/g, '-') + '-folders-' + randomUUID().slice(0, 8) + '.json')
    mkdirSync(join(root, 'binding-backups'), { recursive: true })
    writeFileSync(backupPath, JSON.stringify({ version: 1, index: readIndex(), config: previous }, null, 2), { encoding: 'utf8', flag: 'wx' })
    writeFileSync(configFile + '.tmp', JSON.stringify(config, null, 2), 'utf8')
    renameSync(configFile + '.tmp', configFile)
    try { if (removed.length) writeIndex(kept) } catch (error) {
      try { writeIndex(all) } catch {}
      if (previous === null) unlinkSync(configFile)
      else writeFileSync(configFile, JSON.stringify(previous, null, 2), 'utf8')
      throw new Error('本地文件夹来源保存失败，已回滚；备份：' + backupPath + '；' + error.message)
    }
    return { ...snapshot(), removed: removed.length, backupPath }
  }
  function save(payload) {
    if (!payload || !Array.isArray(payload.workspaceIds) || payload.workspaceIds.some((id) => typeof id !== 'string')) return { ok: false, error: 'workspaceIds 必须是工作区 ID 数组' }
    if (payload.folders !== undefined && (!Array.isArray(payload.folders) || payload.folders.some((f) => typeof f.path !== 'string' || !isAbsolute(f.path)))) return { ok: false, error: 'folders 必须是绝对路径目录数组' }
    const current = snapshot()
    if (payload.revision !== current.revision) return { ok: false, conflict: true, error: '工作区或索引已变化，请重新加载后保存' }
    const wanted = new Set(payload.workspaceIds)
    for (const id of wanted) {
      const w = current.workspaces.find((r) => r.id === id)
      if (!w) return { ok: false, error: '工作区不存在：' + id }
      if (!w.available && !w.bound) return { ok: false, error: '不能新增绑定不可用工作区：' + w.name }
    }
    const indexBefore = readIndex()
    const all = indexBefore.items
    // Remove only entries owned by a workspace that was previously bound and is now unchecked.
    // Keep records whose source cannot be mapped to a registered/legacy workspace.
    const nextFolders = current.folders || []
    const removedFolders = new Set((current.folders || []).filter((f) => !nextFolders.some((n) => n.id === f.id)).map((f) => f.id))
    const removed = all.filter((it) => {
      const source = owner(it, current.workspaces)
      const folderSource = (current.folders || []).find((f) => contains(f.path, it.path))
      return (!!source && source.bound && !wanted.has(source.id)) || (!!folderSource && removedFolders.has(folderSource.id))
    })
    const removedSet = new Set(removed)
    const kept = all.filter((it) => !removedSet.has(it))
    const bindings = current.workspaces.filter((w) => wanted.has(w.id)).map(({ id, name, path }) => ({ id, name, path }))
    const folders = nextFolders
    // Historical legacy rows have no usable root: retaining them cannot admit new files.
    const config = { version: 1, bindings, folders, updatedAt: new Date().toISOString() }
    const backupPath = join(root, 'binding-backups', new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8) + '.json')
    mkdirSync(join(root, 'binding-backups'), { recursive: true })
    const oldConfig = existsSync(configFile) ? readFileSync(configFile, 'utf8') : null
    writeFileSync(backupPath, JSON.stringify({ version: 1, index: readIndex(), config: oldConfig === null ? null : JSON.parse(oldConfig) }, null, 2), { encoding: 'utf8', flag: 'wx' })
    const tmp = configFile + '.tmp'
    // Config gates new writes first. Any index write failure restores the previous gate.
    writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8')
    renameSync(tmp, configFile)
    try { if (removed.length) writeIndex(kept) } catch (e) {
      // Restore both halves if an index writer throws after it has started.
      try { writeIndex(indexBefore.items) } catch {}
      if (oldConfig === null) unlinkSync(configFile)
      else writeFileSync(configFile, oldConfig, 'utf8')
      throw new Error('索引保存失败，已恢复绑定与索引；备份：' + backupPath + '；' + e.message)
    }
    return { ...snapshot(), removed: removed.length, backupPath }
  }
  return { snapshot, access, save, saveFolders, configFile }
}
