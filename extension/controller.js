function watch(site, css, mount) {
  let active = false
  let cleanup
  const style = document.createElement('style')
  style.textContent = css
  function update() {
    const matches = site.matches.some(pattern => {
      const path = pattern.slice(site.origin.length - 2)
      return path.endsWith('*') ? location.pathname.startsWith(path.slice(0, -1))
        : location.pathname === path
    })
    if (active === matches) return
    active = matches
    if (active) {
      if (css) document.documentElement.append(style)
      cleanup = mount()
    } else {
      style.remove()
      cleanup?.()
    }
  }
  update()
  addEventListener('pageshow', update)
  addEventListener('popstate', update)
  setInterval(update, 500)
}
