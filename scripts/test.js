import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {build, tree, digest} from './build.js'

const source = tree('.', ['package.json','extension','scripts'])
const site = 'sites/test.example/'
const config = {name:'<b>Test</b>',id:'test',matches:['https://test.example/posts/*']}
source[site+'site.json'] = JSON.stringify(config)
source[site+'style.css'] = 'h1 { color: green }'
const compile = changes => build({...source, ...changes}, '1234567890abcdef')

test('reject cross-host access, resource loads, unsafe DOM APIs and dependencies', () => {
  for (const url of ['https://*.example/*','http://test.example/*','https://test.example.evil/*'])
    assert.throws(() => compile({[site+'site.json']:JSON.stringify({...config,matches:[url]})}), /host/)
  for (const css of ['@import "x";','a{background:u/**/rl(/x)}','div{background:image-set("x" 1x)}'])
    assert.throws(() => compile({[site+'style.css']:css}), /CSS/)
  for (const js of ['document.body.innerHTML = ""','fetch("/")','eval("1")'])
    assert.throws(() => compile({[site+'index.js']:js}))
  assert.throws(() => compile({'package.json':'{"dependencies":{"unknown":"1"}}'}), /Dependency/)
})
test('route changes mount once and dispose on exit', () => {
  const out = compile({[site+'index.js']:'counts.mount++; return () => counts.dispose++'})
  let tick
  const counts = {mount:0,dispose:0}
  const location = {pathname:'/'}
  runInNewContext(out['test-1234567890abcdef.js'], {
    location, counts, setInterval(fn){tick=fn}, addEventListener(){},
    document:{createElement:()=>({remove(){}}), documentElement:{append(){}}}
  })
  location.pathname='/posts/1'
  tick()
  tick()
  location.pathname='/other'
  tick()
  assert.deepEqual(counts,{mount:1,dispose:1})
  assert.notEqual(digest(out), digest({...out, extra:'x'}))
})

test('registration requires opt-in and grant, revocation cleans up, reload is bounded', async () => {
  const out = compile({})
  const registrations = []
  const state = {}
  let granted = true
  let reloads = 0
  const event = {addListener(){}}
  const chrome = {
    runtime:{onMessage:event,onInstalled:event,onStartup:event,getURL:path=>path,reload(){reloads++}},
    permissions:{onAdded:event,onRemoved:event,contains:async()=>granted},
    alarms:{onAlarm:event,get:async()=>true},
    storage:{onChanged:event, local:{
      setAccessLevel(){},get:async()=>state,set:async values=>Object.assign(state,values),
      remove:async key=>delete state[key]
    }},
    scripting:{
      getRegisteredContentScripts:async()=>registrations.slice(),
      registerContentScripts:async scripts=>registrations.push(...scripts),
      unregisterContentScripts:async ({ids})=>{
        for (const id of ids) registrations.splice(registrations.findIndex(s=>s.id===id),1)
      }
    }
  }
  const context = {chrome,importScripts(){},fetch:async path=>{
    assert.equal(path,'build.json')
    return {json:async()=>({id:'abcdef0123456789'})}
  }}
  await runInNewContext(out['registry.js']+'\n'+out['worker.js']+'\nqueue',context)
  assert.equal(registrations.length,0)
  const key = 'enabled:https://test.example/*'
  state[key]='test'
  await context.reconcile()
  await context.reconcile()
  assert.equal(registrations.length,1)
  assert.equal(registrations[0].world,'ISOLATED')
  granted=false
  await context.reconcile()
  assert.equal(registrations.length,0)
  assert.equal(state[key],undefined)
  await context.poll()
  await context.poll()
  assert.equal(reloads,1)
})

test('toolbar and extension use packaged smileys at each resolution', () => {
  const output = compile({})
  const manifest = JSON.parse(output['manifest.json'])
  assert.deepEqual(manifest.action.default_icon, manifest.icons)
  for (const size of [16, 32, 48, 128]) {
    const png = output[manifest.icons[size]]
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
  }
})

test('laughing face has transparent cheeks and an unfilled grin', async () => {
  const {inflateSync} = await import('node:zlib')
  const output = compile({})
  for (const size of [16, 32, 48, 128]) {
    const png = output['smile-' + size + '.png']
    const pixels = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))
    const scale = size / 16
    const alpha = (x, y) => pixels[y * scale * (4 * size + 1) + 4 * x * scale + 4]
    assert.equal(alpha(2, 8), 0)
    assert.equal(alpha(8, 11), 0)
    assert.ok(alpha(8, 1) > 0)
    assert.ok(alpha(8, 9) > 0)
  }
})

test('session suggestions validate senders, serialize updates, deduplicate and cap at 1000', async () => {
  let listen
  let granted = true
  const origin = 'https://www.youtube.com'
  const sender = {id:'ext', origin, url:origin+'/', frameId:0, tab:{incognito:false}}
  const session = {}
  const chrome = {
    runtime:{id:'ext',getURL:path=>'chrome-extension://ext/'+path,onMessage:{addListener(fn){listen=fn}}},
    permissions:{contains:async()=>granted},
    storage:{
      local:{get:async()=>({['enabled:'+origin+'/*']:'youtube'})},
      session:{get:async()=>({...session}),set:async data=>Object.assign(session,data)}
    }
  }
  const worker = source['extension/worker.js']
  runInNewContext(worker.slice(worker.indexOf('const youtube =')), {chrome})
  const video = n => ({id:String(n).padStart(11,'0'),title:'Video '+n,channel:'Channel',short:false})
  const send = videos => new Promise(resolve => {
    assert.equal(listen({action:'suggestions', videos},sender,resolve),true)
  })
  const message = {action:'suggestions',videos:[video(0)]}
  for (const override of [{origin:'https://example.com'},{frameId:1},{tab:{incognito:true}},{id:'other'}])
    assert.equal(listen(message,{...sender,...override}),undefined)
  assert.equal(listen({action:'clearSuggestions'},sender),undefined)
  assert.equal(listen({...message,videos:[{...video(0),id:'../bad'}]},sender),undefined)
  await Promise.all(Array.from({length:10},(_,i)=>send(Array.from({length:100},(_,j)=>video(i*100+j)))))
  await send([video(0),video(1000)])
  assert.equal(session.suggestions.length,1000)
  assert.equal(session.suggestions[0].id,video(0).id)
  assert.equal(session.suggestions[1].id,video(1000).id)
  assert.equal(new Set(session.suggestions.map(v=>v.id)).size,1000)
  granted=false
  await send([video(3)])
  assert.equal(session.suggestions[0].id,video(0).id)
})
