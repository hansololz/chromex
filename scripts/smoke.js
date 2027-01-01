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
  assert.equal(await evaluate("chrome.runtime.sendMessage({action:'reload'}).then(reply=>reply!=null,()=>false)"),false)
  assert.equal(await evaluate("document.querySelectorAll('section > :not(small,button,a,label)').length"),0)
  assert.equal(await evaluate("performance.getEntriesByType('resource').some(r=>/^https?:/.test(r.name))"),false)
  if (manifest.optional_host_permissions.includes('https://www.youtube.com/*')) {
    assert.equal(await evaluate("document.querySelector('label input[type=checkbox]:disabled:not(:checked)') !== null"),true)
    assert.equal(await evaluate("document.querySelector('label input:disabled:checked')?.parentElement.textContent"),'Hide Playables on YouTube Home')
    const file = await evaluate("SITES.find(site=>site.id==='youtube').file")
    const script = readFileSync(stage+'/'+file,'utf8')
    const captured = await evaluate(`(async () => {
      const doc = new DOMParser().parseFromString(
        '<base href="https://www.youtube.com/"><ytd-browse page-subtype="home"><ytd-rich-grid-renderer></ytd-rich-grid-renderer></ytd-browse>', 'text/html')
      const grid = doc.querySelector('ytd-rich-grid-renderer')
      const card = (id,short=false) => {
        const item = doc.createElement('ytd-rich-item-renderer')
        const a = doc.createElement('a')
        a.href = short ? '/shorts/' + id : '/watch?v=' + id + '&tracking=discard'
        const h = doc.createElement('h3')
        h.textContent = '<b>video</b>'
        item.append(a,h)
        return item
      }
      grid.append(card('abcdefghijk'), card('invalid'))
      const ad = card('sponsored01')
      ad.append(doc.createElement('ytd-ad-slot-renderer'))
      grid.append(ad)
      const before = doc.body.outerHTML
      const results = []
      const route = {pathname:'/'}
      const timers = []
      let filters = {shorts:false,playables:false}
      let listener
      const mock = {runtime:{id:'test',
        onMessage:{addListener(fn){listener=fn},removeListener(fn){if(listener===fn) listener=null}},
        sendMessage:async msg => msg.action === 'getHomeFilters' ? filters : results.push(...msg.videos)}}
      const toggle = async (shorts,playables) => {
        filters = {shorts,playables}
        listener({action:'homeFiltersChanged'},{id:'test'})
      }
      ;((document, location, chrome, setInterval, addEventListener) => {
        ${script}
      })(doc,route,mock,fn=>timers.push(fn),()=>{})
      await new Promise(resolve=>setTimeout(resolve,300))
      if (doc.body.outerHTML !== before) throw Error('Changed YouTube markup')
      const selector = doc.querySelector('style').textContent.split('{')[0].trim()
      const shelf = doc.createElement('ytd-rich-section-renderer')
      shelf.innerHTML = '<ytd-rich-shelf-renderer is-shorts></ytd-rich-shelf-renderer>'
      grid.append(shelf)
      await toggle(false,true)
      const games = doc.createElement('ytd-rich-section-renderer')
      games.innerHTML = '<a href="/playables">Games</a>'
      const game = doc.createElement('ytd-rich-item-renderer')
      game.innerHTML = '<a href="/playables/123">Play</a>'
      grid.append(games,game)
      if (!games.matches(selector) || !game.matches(selector) || shelf.matches(selector) || grid.firstChild.matches(selector))
        throw Error('Incorrect Playables filtering')
      await toggle(true,false)
      if (games.matches(selector) || game.matches(selector)) throw Error('Playables still hidden')
      const short = card('shorts12345',true)
      grid.append(short)
      if (!shelf.matches(selector) || !short.matches(selector) || grid.firstChild.matches(selector))
        throw Error('Incorrect Shorts filtering')
      await toggle(false,false)
      if (doc.querySelector(selector)) throw Error('Shorts still hidden')
      await toggle(true,true)
      if (!games.matches(selector) || !short.matches(selector)) throw Error("Combined filters failed")
      await new Promise(resolve=>setTimeout(resolve,300))
      const watch = doc.createElement('ytd-watch-flexy')
      const related = doc.createElement('div')
      related.id = 'related'
      const compact = doc.createElement('ytd-compact-video-renderer')
      compact.append(...card('watch123456').children)
      related.append(compact)
      watch.append(related)
      doc.body.append(watch)
      route.pathname = '/watch'
      timers[0]()
      await new Promise(resolve=>setTimeout(resolve,300))
      if (doc.querySelector(selector) || related.classList.contains('chromex-hide-shorts'))
        throw Error('Filter active on watch page')
      route.pathname = '/results'
      timers.at(-1)()
      if (listener) throw Error('Home filter listener still active')
      grid.append(card('search12345'))
      await new Promise(resolve=>setTimeout(resolve,300))
      return results
    })()`)
    assert.deepEqual(captured.map(v=>v.id),['abcdefghijk','shorts12345','watch123456'])
    assert.equal(captured[1].short,true)
    await evaluate('chrome.storage.session.set({suggestions:'+JSON.stringify(captured)+'})')
    await call('Page.navigate',{url:worker.url.replace('/worker.js','/history.html')},sessionId)
    for (let i=0;i<40;i++) {
      await delay(100)
      if (await evaluate("document.querySelectorAll('main a').length===3")) break
    }
    assert.equal(await evaluate("document.querySelector('main b').textContent"),'<b>video</b>')
    assert.equal(await evaluate("document.querySelector('main a').href"),'https://www.youtube.com/watch?v=abcdefghijk')
    assert.equal(await evaluate("document.querySelector('img').src"),'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg')
    assert.equal(await evaluate("chrome.runtime.sendMessage({action:'clearSuggestions'})"),true)
    assert.deepEqual(await evaluate('chrome.storage.session.get(null)'),{})
  }
  console.log('Popup, build ID, denied-by-default access and ignored message verified')
} finally {
  browser.kill()
}
