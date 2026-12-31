import {existsSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync, lstatSync, mkdtempSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {build, digest, tree, requireSafe} from './build.js'

const state = '.chromex'
const lock = state + '/lock'
const latest = state + '/current.json'
const review = state + '/review.json'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
function save(path, value) {
  const tmp = path + '.' + randomBytes(8).toString('hex')
  writeFileSync(tmp, JSON.stringify(value, null, 2), {flag: 'wx'})
  renameSync(tmp, path)
}
function inputs() {
  return tree('.', ['extension','sites','scripts','package.json'])
}
function run(cmd, args) {
  const result = spawnSync(cmd, args, {stdio: 'inherit'})
  requireSafe(result.status === 0, cmd + ' failed')
}

function release(work) {
  const [action, fingerprint, ...notes] = process.argv.slice(2)
  requireSafe(['check','review','deploy','rollback'].includes(action), 'Unknown action')
  const current = existsSync(latest) ? read(latest) : null
  const rollback = action === 'rollback'
  const currentInputs = inputs()
  let source = currentInputs
  if (rollback) {
    requireSafe(current?.previous, 'No previous release')
    const previous = read(state + '/' + current.previous + '.json')
    requireSafe(previous.hash === current.previous && digest(previous.source) === previous.hash,
      'Damaged rollback snapshot')
    source = previous.source
  }
  const hash = digest(source)
  const id = randomBytes(8).toString('hex')
  const output = build(source, id)
  const hosts = JSON.parse(output['manifest.json']).optional_host_permissions
  const report = {id, hash, packageHash: digest(output), hosts, previousHosts: current?.hosts || [],
    checked: new Date().toISOString(), dependencies: 'none'}
  console.log('Source', hash, '\nHosts', hosts, '\nPrevious hosts', report.previousHosts)
  const stage = work + '/stage'
  mkdirSync(stage)
  for (const [name, code] of Object.entries(output)) writeFileSync(stage + '/' + name, code, {flag:'wx'})
  run(process.execPath, ['--test','scripts/test.js'])
  run(process.execPath, ['scripts/smoke.js', stage])
  report.checks = 'Build validation, regression tests and isolated Brave smoke test passed'
  const verify = () => {
    requireSafe(digest(tree(stage)) === report.packageHash, 'Staged files changed')
    requireSafe(digest(inputs()) === digest(currentInputs), 'Source changed during checks')
  }
  verify()
  save(state + '/audit.json', report)
  if (action === 'check') return
  if (action === 'review') {
    requireSafe(fingerprint === hash && notes.join(' ').trim(), 'Supply audited source hash and review notes')
    save(review, {hash, notes: notes.join(' '), reviewed: new Date().toISOString()})
    return
  }
  const snapshot = state + '/' + hash + '.json'
  const approval = rollback ? read(snapshot).approval : existsSync(review) && read(review)
  requireSafe(approval?.hash === hash && approval.notes, 'Review required for this source hash')
  if (current) {
    requireSafe(existsSync('dist') && digest(tree('dist')) === current.packageHash,
      'Installed files differ from release record')
  } else requireSafe(!existsSync('dist'), 'Refusing to overwrite unmanaged dist')
  save(snapshot, {hash, source, approval})
  report.approval = approval
  report.previous = current?.hash === hash ? current.previous : current?.hash || null
  save(state + '/release-' + id + '.json', report)
  verify()
  if (current) renameSync('dist', work + '/old')
  try {
    renameSync(stage, 'dist')
    requireSafe(digest(tree('dist')) === report.packageHash, 'Published files changed')
    save(latest, report)
  } catch (error) {
    if (existsSync('dist')) renameSync('dist', work + '/failed')
    if (current) renameSync(work + '/old', 'dist')
    throw error
  }
  published = true
  console.log('Published', id, 'to dist/. Verify this ID in the Brave popup.')
}

let published = false
let locked = false
let work
try {
  mkdirSync(state, {recursive:true, mode:0o700})
  requireSafe(!lstatSync(state).isSymbolicLink(), 'Unsafe state directory')
  mkdirSync(lock)
  locked = true
  work = mkdtempSync(state + '/work-')
  release(work)
} catch (error) {
  console.error('Blocked:', error.message)
  process.exitCode = 1
} finally {
  if (work && (published || !existsSync(work + '/old'))) rmSync(work, {recursive:true})
  if (locked) rmSync(lock, {recursive:true})
}
