// Launch an isolated headless profile. DevTools is only reachable via child pipes.
import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const stage = resolve(process.argv[2])
const browser = spawn('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', [
  '--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--disable-sync','--remote-debugging-pipe','--host-resolver-rules=MAP * ~NOTFOUND',
  '--user-data-dir=' + stage + '-profile','--disable-extensions-except=' + stage,
  '--load-extension=' + stage,'about:blank'
], {stdio:['ignore','ignore','pipe','pipe','pipe']})
let errors = ''
browser.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1200) })
const pending = new Map()
let buffer = ''
let seq = 0
function call(method, params = {}, sessionId) {
  return new Promise((resolve,reject) => {
    const id = ++seq
    const timer = setTimeout(() => reject(Error('Browser timeout: ' + method + ' ' + errors)), 10000)
    pending.set(id, msg => {
      clearTimeout(timer)
      if (msg.error) reject(Error(msg.error.message))
      else resolve(msg.result)
    })
    browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
  })
}
browser.stdio[4].setEncoding('utf8')
browser.stdio[4].on('data', chunk => {
  const parts = (buffer + chunk).split('\0')
  buffer = parts.pop()
  for (const part of parts) {
    const msg = JSON.parse(part)
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  }
})
try {
  console.log('Isolated Brave', (await call('Browser.getVersion')).product)
  let worker
  for (let i=0; i<50 && !worker; i++) {
    await delay(100)
    worker = (await call('Target.getTargets')).targetInfos.find(t =>
      t.type === 'service_worker' && t.url.endsWith('/worker.js'))
  }
  assert.ok(worker, 'Missing worker: ' + errors)
  const {targetId} = await call('Target.createTarget',{url:worker.url.replace('/worker.js','/popup.html')})
  const {sessionId} = await call('Target.attachToTarget',{targetId,flatten:true})
  async function evaluate(expression) {
    const reply = await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId)
    assert.ok(!reply.exceptionDetails,reply.exceptionDetails?.exception?.description)
    return reply.result.value
  }
  for (let i=0; i<40; i++) {
    await delay(100)
    if (await evaluate("document.querySelector('code')?.textContent && typeof SITES !== 'undefined' && document.querySelectorAll('section').length === SITES.length && (async () => (await chrome.storage.local.get('running')).running)()")) break
  }
  assert.equal(await evaluate("document.querySelector('code')?.textContent"),
    JSON.parse(readFileSync(stage+'/build.json')).id)
  const manifest = JSON.parse(readFileSync(stage+'/manifest.json'))
  assert.equal(await evaluate("document.querySelectorAll('section button').length"),
    manifest.optional_host_permissions.length)
  assert.equal(await evaluate("document.querySelector('p').textContent"),'')
  assert.deepEqual(await evaluate('chrome.scripting.getRegisteredContentScripts()'),[])
  assert.equal(await evaluate("chrome.runtime.sendMessage({action:'reload'}).then(()=>true,()=>false)"),false)
  assert.equal(await evaluate("document.querySelectorAll('section > :not(small,button)').length"),0)
  assert.equal(await evaluate("performance.getEntriesByType('resource').some(r=>/^https?:/.test(r.name))"),false)
  console.log('Popup, build ID, denied-by-default access and ignored message verified')
} finally {
  browser.kill()
}
