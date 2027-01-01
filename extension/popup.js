document.querySelector('code').textContent = BUILD
document.querySelector('#reload').onclick = () => chrome.runtime.reload()
const statusLine = document.querySelector('p')
async function render() {
  const {error, warning, running} = await chrome.storage.local.get(['error', 'warning', 'running'])
  document.querySelector('code').textContent = running || BUILD
  statusLine.textContent = error || warning || (running && running !== BUILD ? 'New build pending. Reload Chromex.' : '')
  const list = document.createDocumentFragment()
  for (const site of SITES) {
    const section = document.createElement('section')
    const details = document.createElement('small')
    const button = document.createElement('button')
    const permissions = {origins: [site.origin]}
    const key = 'enabled:' + site.origin
    const enabled = (await chrome.storage.local.get(key))[key] === site.id &&
      await chrome.permissions.contains(permissions)
    details.textContent = ['Access: ' + site.origin, 'Applies to: ' + site.matches.join(', ')].join('\n')
    button.textContent = enabled ? 'Disable' : 'Enable'
    button.onclick = async () => {
      button.disabled = true
      try {
        const ok = enabled ? await chrome.permissions.remove(permissions)
          : await chrome.permissions.request(permissions)
        if (enabled) await chrome.storage.local.remove(key)
        else if (ok) await chrome.storage.local.set({[key]: site.id})
        await render()
        if (!ok) statusLine.textContent = 'Site access unchanged.'
      } catch {
        button.disabled = false
        statusLine.textContent = 'Could not change site access.'
      }
    }
    section.append(site.name, details, button)
    if (site.id === 'youtube') {
      const settings = await chrome.storage.local.get({hideHomeShorts:false, hideHomePlayables:true})
      for (const name of ['Shorts', 'Playables']) {
        const key = 'hideHome' + name
        const label = document.createElement('label')
        const toggle = document.createElement('input')
        toggle.type = 'checkbox'
        toggle.disabled = !enabled
        toggle.checked = settings[key] === true
        toggle.onchange = async () => {
          try {
            await chrome.storage.local.set({[key]: toggle.checked})
          } catch {
            toggle.checked = !toggle.checked
            statusLine.textContent = 'Could not save the ' + name + ' setting.'
          }
        }
        label.append(toggle, 'Hide ' + name + ' on YouTube Home')
        section.append(label)
      }
      const {suggestions = []} = await chrome.storage.session.get('suggestions')
      const link = document.createElement('a')
      link.href = 'history.html'
      link.target = '_blank'
      link.rel = 'noopener'
      link.textContent = 'View session history (' + suggestions.length + ') ↗'
      section.append(link)
    }
    list.append(section)
  }
  document.querySelector('main').replaceChildren(list)
}
chrome.storage.onChanged.addListener(render)
render()
