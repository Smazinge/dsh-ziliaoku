/** All mutations are confined to the guarded OS-temp fixture. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createFixtureHarness } from './selftest.mjs'

const h = await createFixtureHarness('index-clear')
const { check } = h
try {
  h.apply()
  const image = h.file(join(h.space, 'original', 'image.png'))
  const sourceConfig = join(h.root, 'workspace-bindings.json')
  const configRaw = JSON.stringify({ version: 1, bindings: [], folders: [] })
  writeFileSync(sourceConfig, configRaw)
  const raw = JSON.stringify({ items: [{ id: 'a', path: image }, { id: 'hidden', isDraft: true }], customMetadata: 'preserve in backup', updatedAt: 'fixture' })
  writeFileSync(h.index, raw)
  let state = await h.call('/index-clear')
  check('prepare counts raw index including hidden entries', state.status === 200 && state.json.count === 2)
  h.setAuth('missing')
  let r = await h.call('/index-clear', 'POST', { confirmed: true, revision: state.json.revision })
  check('unauthenticated clear denied with index unchanged', r.status === 401 && readFileSync(h.index, 'utf8') === raw)
  h.setAuth('guest')
  r = await h.call('/index-clear', 'POST', { confirmed: true, revision: state.json.revision })
  check('non-owner clear denied', r.status === 403 && readFileSync(h.index, 'utf8') === raw)
  h.setAuth('owner')
  r = await h.call('/index-clear', 'POST', { revision: state.json.revision })
  check('explicit confirmation required', r.status === 400 && readFileSync(h.index, 'utf8') === raw)
  r = await h.call('/index-clear', 'POST', { confirmed: true, revision: 'stale' })
  check('stale revision rejected without writes', r.status === 409 && readFileSync(h.index, 'utf8') === raw)
  r = await h.call('/index-clear', 'POST', { confirmed: true, revision: state.json.revision })
  check('clear removes every raw index record', r.status === 200 && r.json.removed === 2 && JSON.parse(readFileSync(h.index, 'utf8')).items.length === 0, r)
  check('backup is exact original bytes including extra metadata', readFileSync(r.json.backupPath, 'utf8') === raw)
  check('source image and source configuration untouched', existsSync(image) && readFileSync(sourceConfig, 'utf8') === configRaw)
  state = await h.call('/index-clear')
  r = await h.call('/index-clear', 'POST', { confirmed: true, revision: state.json.revision })
  check('empty clear is idempotent and makes no extra backup', r.status === 200 && r.json.removed === 0 && r.json.backupPath === null && readdirSync(join(h.root, 'index-backups')).length === 1)
  writeFileSync(h.index, 'corrupted-json')
  r = await h.call('/index-clear')
  check('corrupt index fails closed instead of pretending empty', r.status === 500 && readFileSync(h.index, 'utf8') === 'corrupted-json')
  writeFileSync(h.index, raw)
  state = await h.call('/index-clear')
  const blocked = join(h.root, 'index-backups')
  // Make the atomic index temporary path a directory: backup succeeds, clear must fail.
  mkdirSync(h.index + '.tmp')
  r = await h.call('/index-clear', 'POST', { confirmed: true, revision: state.json.revision })
  check('index write failure preserves original and keeps backup', r.status === 500 && readFileSync(h.index, 'utf8') === raw && readdirSync(blocked).length === 2)
  h.summary()
} finally { h.close() }
