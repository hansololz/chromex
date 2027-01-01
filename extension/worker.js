importScripts('registry.js')

async function reconcile() {
  await chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'})
  const desired = []
  for (const site of SITES) {
    const key = 'enabled:' + site.origin
    const state = await chrome.storage.local.get(key)
    if (state[key] !== site.id) continue
    if (await chrome.permissions.contains({ origins: [site.origin] })) {
      desired.push({
        id: site.id, matches: [site.origin], js: [site.file],
        runAt: 'document_idle', allFrames: false, world: 'ISOLATED',
        persistAcrossSessions: false
      })
    } else await chrome.storage.local.remove(key)
  }
  const current = await chrome.scripting.getRegisteredContentScripts()
  const stale = current.filter(old => !desired.some(next =>
    next.id === old.id && next.js[0] === old.js[0] && next.matches[0] === old.matches[0]))
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale.map(s => s.id) })
  const add = desired.filter(next => !current.some(old => old.id === next.id && !stale.includes(old)))
  if (add.length) await chrome.scripting.registerContentScripts(add)
  await chrome.storage.local.remove('error')
}

let queue = Promise.resolve()
function sync() {
  queue = queue.then(reconcile).catch(() =>
    chrome.storage.local.set({error: 'Registration failed. Check site access and reload Chromex.'}))
}
chrome.storage.onChanged.addListener(changes => {
  if (changes.hideHomeShorts || changes.hideHomePlayables) {
    chrome.tabs.query({url: access}).then(tabs => {
      for (const tab of tabs) {
        if (tab.incognito) continue
        chrome.tabs.sendMessage(tab.id, {
          action:'homeFiltersChanged'
        }, {frameId:0}).catch(() => {}) // The tab may predate registration.
      }
    })
  }
  if (Object.keys(changes).some(key => key.startsWith('enabled:'))) sync()
})
chrome.permissions.onAdded.addListener(sync)
chrome.permissions.onRemoved.addListener(sync)
chrome.runtime.onInstalled.addListener(sync)
chrome.runtime.onStartup.addListener(sync)
sync()

async function poll() {
  const response = await fetch(chrome.runtime.getURL('build.json'), {cache: 'no-store'})
  const {id} = await response.json()
  if (id === BUILD) return chrome.storage.local.remove('warning')
  if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return
  const {attempt} = await chrome.storage.local.get('attempt')
  if (attempt === id) {
    await chrome.storage.local.set({warning: 'New build pending. Reload Chromex manually.'})
    return
  }
  await chrome.storage.local.set({attempt: id})
  chrome.runtime.reload()
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'deploy') poll().catch(() =>
    chrome.storage.local.set({warning: 'Build unavailable. Check deployment.'}))
})
chrome.alarms.get('deploy').then(alarm => {
  if (!alarm) return chrome.alarms.create('deploy', {periodInMinutes: 1})
})
chrome.storage.local.set({running: BUILD})

// Serialize tab updates and clears so a stale read cannot undo another update.
const youtube = 'https://www.youtube.com'
const access = youtube + '/*'
let historyQueue = Promise.resolve()
function validVideo(video) {
  return video && Object.keys(video).length === 4 &&
    typeof video.id === 'string' && /^[\w-]{11}$/.test(video.id) &&
    typeof video.title === 'string' && video.title.trim() && video.title.length <= 300 &&
    typeof video.channel === 'string' && video.channel.length <= 120 &&
    typeof video.short === 'boolean'
}

async function saveSuggestions(videos) {
  const key = 'enabled:' + access
  if ((await chrome.storage.local.get(key))[key] !== 'youtube' ||
      !await chrome.permissions.contains({origins:[access]})) return
  const {suggestions = []} = await chrome.storage.session.get('suggestions')
  const fresh = new Map(videos.map(video => [video.id, video]))
  const ordered = [...fresh.values(), ...suggestions.filter(video => !fresh.has(video.id))]
  await chrome.storage.session.set({suggestions:ordered.slice(0,1000)})
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || sender.tab?.incognito !== false) return
  if (sender.origin === youtube && sender.url?.startsWith(youtube + '/') && message?.action === 'getHomeFilters') {
    chrome.storage.local.get({hideHomeShorts:false, hideHomePlayables:true}).then(state => {
      respond({shorts:state.hideHomeShorts === true, playables:state.hideHomePlayables === true})
    }, () => respond({}))
    return true
  }
  const clear = message?.action === 'clearSuggestions' && sender.url === chrome.runtime.getURL('history.html')
  if (!clear && !(sender.origin === youtube && sender.url?.startsWith(youtube + '/') &&
      message?.action === 'suggestions' && Array.isArray(message.videos) &&
      message.videos.length > 0 && message.videos.length <= 100 && message.videos.every(validVideo))) return
  historyQueue = historyQueue.then(() => clear
    ? chrome.storage.session.remove('suggestions')
    : saveSuggestions(message.videos)).then(() => respond(true), () => respond(false))
  return true
})
