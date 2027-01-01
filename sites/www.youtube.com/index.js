// Only inspect recommendation cards within the active feed or watch sidebar.
const cards = 'ytd-rich-item-renderer, ytd-compact-video-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model, ytd-reel-item-renderer'
const seen = new WeakMap()
const pending = new Set()
let timer
function flush() {
  timer = undefined
  if (!['/', '/watch'].includes(pagePath())) {
    pending.clear()
    return
  }
  const batch = new Map()
  for (const card of pending) {
    if (!card.isConnected || card.closest('[hidden], ytd-in-feed-ad-layout-renderer, ytd-promoted-video-renderer, ytd-ad-slot-renderer, ytd-display-ad-renderer') ||
        card.querySelector('ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-video-renderer')) continue
    const links = [...card.querySelectorAll('a')]
    const link = links.find(a => a.origin === 'https://www.youtube.com' &&
      (a.pathname === '/watch' || a.pathname.startsWith('/shorts/')))
    if (!link) continue
    const short = link.pathname.startsWith('/shorts/')
    const id = short ? link.pathname.split('/')[2] :
      link.pathname === '/watch' && new URLSearchParams(link.search).get('v')
    if (!id || !/^[\w-]{11}$/.test(id) || seen.get(card) === id) continue
    const heading = card.querySelector('#video-title, #video-title-link, .yt-lockup-metadata-view-model__title, .shortsLockupViewModelHostMetadataTitle, h3')
    const title = (heading?.getAttribute('title') || heading?.textContent || link.getAttribute('title'))?.trim()
    if (!title) continue
    const author = card.querySelector('ytd-channel-name, #channel-name') ||
      links.find(a => /^\/(?:@|channel\/)/.test(a.pathname) && a.textContent.trim())
    const channel = author?.textContent.trim() || ''
    seen.set(card, id)
    batch.set(id, {id, title:title.slice(0,300), channel:channel.slice(0,120), short})
  }
  pending.clear()
  const videos = [...batch.values()]
  for (let i = 0; i < videos.length; i += 100) record(videos.slice(i, i + 100))
}

function collect(node) {
  const parent = node.parentElement?.closest(cards)
  if (parent) pending.add(parent)
  if (node.matches?.(cards)) pending.add(node)
  node.querySelectorAll?.(cards).forEach(card => pending.add(card))
  if (pending.size && !timer) timer = setTimeout(flush, 200)
}

const observer = new MutationObserver(changes => {
  for (const change of changes) {
    if (change.type === 'childList') change.addedNodes.forEach(collect)
    else collect(change.target)
  }
})
let root
let filters = {}
function updateFilters() {
  root?.classList.toggle('chromex-hide-shorts', pagePath() === '/' && filters.shorts === true)
  root?.classList.toggle('chromex-hide-playables', pagePath() === '/' && filters.playables === true)
}
const stopWatching = watchHomeFilters(settings => {
  filters = settings
  updateFilters()
})
function attach() {
  const next = document.querySelector(pagePath() === '/' ?
    'ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer' :
    'ytd-watch-flexy:not([hidden]) #related')
  if (root === next) return
  root?.classList.remove('chromex-hide-shorts', 'chromex-hide-playables')
  observer.disconnect()
  pending.clear()
  root = next
  if (!root) return
  updateFilters()
  observer.observe(root, {childList:true, subtree:true, characterData:true, attributeFilter:[linkAttribute,'title']})
  collect(root)
}
attach()
const interval = setInterval(attach, 750)
return () => {
  observer.disconnect()
  stopWatching()
  root?.classList.remove('chromex-hide-shorts', 'chromex-hide-playables')
  clearInterval(interval)
  clearTimeout(timer)
}
