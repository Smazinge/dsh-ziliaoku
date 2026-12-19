import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createWorkspaceBindings } from '../lib/workspace-bindings.mjs'
const temp = mkdtempSync(join(tmpdir(), 'ziliao-bindings-'))
let checks = 0
const check = (fn) => { fn(); checks++ }
try {
  const a = join(temp, 'A'), b = join(temp, 'B'), nested = join(a, 'nested')
  for (const d of [a,b,nested]) mkdirSync(d, { recursive: true })
  const af = join(a, 'one.png'), bf = join(b,'two.png'), nf = join(nested,'three.png')
  for (const p of [af,bf,nf]) writeFileSync(p, 'fake image')
  let registry = [{ id:'a', name:'重名',path:a },{id:'b',name:'重名',path:b},{id:'n',name:'子工作区',path:nested}]
  let items = [{id:'1',path:af,workspace:'wrong-name'},{id:'2',path:bf,workspace:'重名'},{id:'3',path:nf,workspace:'子工作区'},{id:'4',path:join(temp,'gone','old.png'),workspace:'旧工作区'}]
  const before = structuredClone(items)
  let failWrite = false
  const create = () => createWorkspaceBindings({root:join(temp,'data'),listRegistered:()=>registry,readIndex:()=>({items:structuredClone(items),updatedAt:'fixed'}),writeIndex:(list)=>{if(failWrite)throw Error('fixture failure'); items=list}})
  let store=create()
  let s=store.snapshot()
  check(()=>assert.equal(s.configured,false))
  check(()=>assert.equal(s.workspaces.length,4))
  check(()=>assert.equal(s.workspaces.find(w=>w.id==='a').indexed,1))
  check(()=>assert.equal(s.workspaces.find(w=>w.id==='n').indexed,1))
  check(()=>assert.equal(s.workspaces.filter(w=>w.name==='重名').length,2))
  check(()=>assert.equal(store.access(bf).ok,true))
  check(()=>assert.equal(store.save({workspaceIds:['unknown'],revision:s.revision}).ok,false))
  check(()=>assert.equal(store.save({workspaceIds:['a'],revision:'old'}).conflict,true))
  const saved=store.save({workspaceIds:['a','b','n'],revision:s.revision})
  check(()=>assert.equal(saved.ok,true))
  check(()=>assert.equal(saved.removed,0))
  check(()=>assert.deepEqual(items,before))
  check(()=>assert.deepEqual(JSON.parse(readFileSync(saved.backupPath,'utf8')).index.items,before))
  check(()=>assert.equal(JSON.parse(readFileSync(saved.backupPath,'utf8')).config,null))
  check(()=>assert.ok([af,bf,nf].every(p=>existsSync(p))))
  check(()=>assert.equal(store.access(af).workspace.id,'a'))
  check(()=>assert.equal(store.access(bf).ok,true))
  check(()=>assert.equal(store.access(nf).ok,true))
  check(()=>assert.equal(store.access(join(temp,'A-other','x.png')).ok,false))
  store=create()
  check(()=>assert.equal(store.snapshot().boundCount,3))
  // Actual unbind: only confirmed records under formerly bound roots are removed.
  let us=store.snapshot()
  const unbound=store.save({workspaceIds:['a'],revision:us.revision})
  check(()=>assert.equal(unbound.removed,2))
  check(()=>assert.deepEqual(items,[before[0],before[3]]))
  check(()=>assert.ok([af,bf,nf].every(p=>existsSync(p))))
  // Rebind A for subsequent stale-revision/rebind assertions.
  us=store.snapshot()
  store.save({workspaceIds:['a'],revision:us.revision})
  s=store.snapshot()
  check(()=>assert.equal(store.save({workspaceIds:['a'],revision:us.revision}).conflict,true))
  s=store.snapshot()
  const rebind=store.save({workspaceIds:['a','b'],revision:s.revision})
  check(()=>assert.equal(rebind.removed,0))
  check(()=>assert.equal(store.access(bf).ok,true))
  registry=registry.filter(w=>w.id!=='b')
  check(()=>assert.equal(store.access(bf).ok,false))
  check(()=>assert.equal(store.snapshot().workspaces.find(w=>w.id==='b').registered,false))
  s=store.snapshot()
  store.save({workspaceIds:[],revision:s.revision})
  check(()=>assert.deepEqual(items,[before[3]]))
  check(()=>assert.equal(store.access(af).ok,false))
  s=store.snapshot()
  const restoreBinding=store.save({workspaceIds:['a'],revision:s.revision})
  check(()=>assert.equal(restoreBinding.ok,true))
  items=[before[0]]
  s=store.snapshot()
  failWrite=true
  const configBefore=readFileSync(store.configFile,'utf8')
  check(()=>assert.throws(()=>store.save({workspaceIds:[],revision:s.revision}),/已恢复绑定/))
  check(()=>assert.equal(readFileSync(store.configFile,'utf8'),configBefore))
  check(()=>assert.deepEqual(items,[before[0]]))
  failWrite=false
  writeFileSync(store.configFile,'broken')
  check(()=>assert.throws(()=>store.access(af)))
  console.log(`workspace bindings: ${checks} assertions passed; original fixture files unchanged`)
} finally { rmSync(temp,{recursive:true,force:true}) }
