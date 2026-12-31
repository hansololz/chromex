const search = document.querySelector('input')
const clear = document.querySelector('button')
const statusLine = document.querySelector('p')
const grid = document.querySelector('main')
let videos = []

function render() {
  const query = search.value.trim().toLowerCase()
  const matches = videos.filter(v => (v.title + ' ' + v.channel).toLowerCase().includes(query))
  clear.disabled = !videos.length
  statusLine.textContent = !videos.length ? 'No suggestions yet. Enable YouTube in Chromex and refresh your YouTube tab.'
    : matches.length + ' of ' + videos.length + ' · Most recent first · Clears when Brave quits or Chromex reloads'
  const items = document.createDocumentFragment()
  for (const video of matches) {
    const link = document.createElement('a')
    link.href = 'https://www.youtube.com/' + (video.short ? 'shorts/' : 'watch?v=') + video.id
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    const image = document.createElement('img')
    image.alt = ''
    image.loading = 'lazy'
    image.referrerPolicy = 'no-referrer'
    image.src = 'https://i.ytimg.com/vi/' + video.id + '/hqdefault.jpg'
    const title = document.createElement('b')
    title.textContent = video.title
    const channel = document.createElement('small')
    channel.textContent = video.channel
    link.append(image, title, channel)
    items.append(link)
  }
  grid.replaceChildren(items)
}
async function refresh() {
  videos = (await chrome.storage.session.get('suggestions')).suggestions || []
  render()
}
chrome.storage.session.onChanged.addListener(refresh)
search.oninput = render
clear.onclick = async () => {
  if (confirm('Clear all suggestions from this session?')) {
    if (!await chrome.runtime.sendMessage({action:'clearSuggestions'}))
      statusLine.textContent = 'Could not clear history.'
  }
}
refresh()
