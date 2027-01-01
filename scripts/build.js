import {smiley} from './icon.js'
import {createHash} from 'node:crypto'
import {Script} from 'node:vm'
import {readFileSync, readdirSync, lstatSync} from 'node:fs'
import {join} from 'node:path'

export function requireSafe(condition, reason) {
  if (!condition) throw new Error(reason)
}

export function digest(files) {
  return createHash('sha256').update(JSON.stringify(Object.entries(files).sort(([a],[b]) =>
    a < b ? -1 : a > b ? 1 : 0))).digest('hex')
}

export function tree(root, paths = ['']) {
  const files = {}
  function visit(path) {
    const file = join(root, path)
    const info = lstatSync(file)
    requireSafe(!info.isSymbolicLink(), 'Symlink rejected: ' + file)
    if (info.isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(join(path, name))
    } else {
      requireSafe(info.isFile() && info.size < 1000000 && path !== '__proto__', 'Invalid file: ' + file)
      const bytes = readFileSync(file)
      if (/^smile-(16|32|48|128)\.png$/.test(path)) {
        files[path] = bytes
        return
      }
      requireSafe(bytes.equals(Buffer.from(bytes.toString())), 'Expected UTF-8: ' + file)
      files[path] = bytes.toString()
    }
  }
  paths.forEach(visit)
  return files
}

function checkCSS(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  requireSafe(!/[@\\]|(?:url|src|image|image-set|cross-fade|paint|element)\s*\(|https?:|data:/i.test(plain),
    'Unsafe CSS or unsupported resource directive')
}

function checkJS(path, code) {
  new Script(code, {filename: path})
  requireSafe(!/\b(?:eval|Function|XMLHttpRequest|WebSocket|EventSource|sendBeacon|innerHTML|outerHTML|insertAdjacentHTML|onMessageExternal|onConnectExternal|postMessage|cookie|localStorage|sessionStorage|import|write|writeln)\b/.test(code),
    'Unsafe JS API: ' + path)
  if (path !== 'worker.js') {
    requireSafe(!/\b(?:fetch|importScripts)\b/.test(code), 'Unexpected resource load: ' + path)
  } else {
    requireSafe((code.match(/\bfetch\b/g) || []).length === 1 &&
      code.includes("fetch(chrome.runtime.getURL('build.json'), {cache: 'no-store'})"),
      'Unexpected worker request')
  }
}

export function build(source, id) {
  const output = {}
  const hosts = new Set()
  for (const [path, text] of Object.entries(source)) {
    requireSafe(!/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA[A-Z0-9]{16}|ghp_\w{30,}|sk-[\w-]{24,})/.test(text),
      'Possible secret in ' + path)
    if (path.startsWith('sites/')) {
      const match = /^sites\/([a-z0-9.-]+)\/(site\.json|style\.css|index\.js|fixture\.html)$/.exec(path)
      requireSafe(match, 'Unexpected site file: ' + path)
      hosts.add(match[1])
    } else if (path.startsWith('extension/')) {
      const name = path.slice(10)
      requireSafe(['worker.js','popup.html','popup.css','popup.js','controller.js','history.html','history.css','history.js'].includes(name),
        'Unexpected extension file: ' + path)
      if (name !== 'controller.js') output[name] = text
    } else requireSafe(/^scripts\/[a-z-]+\.js$|^package\.json$/.test(path), 'Unexpected input: ' + path)
  }
  const pkg = JSON.parse(source['package.json'])
  requireSafe(!Object.keys(pkg).some(key => /dependencies|workspaces/i.test(key)),
    'Dependency-free build required. Add locked installs and advisory checks before adding packages.')
  requireSafe(output['popup.html'] && output['popup.js'] && output['popup.css'] && output['worker.js'] &&
    source['extension/controller.js'], 'Missing extension file')
  const sites = []
  for (const host of hosts) {
    requireSafe(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host), 'Invalid host')
    const base = 'sites/' + host + '/'
    const {id: key, name, matches} = JSON.parse(source[base + 'site.json'])
    const origin = 'https://' + host + '/*'
    requireSafe(typeof key === 'string' && /^[a-z][a-z0-9-]{0,50}$/.test(key) &&
      !sites.some(s => s.id === key) && typeof name === 'string' && name.trim() && name.length <= 100,
      'Invalid or duplicate site identity')
    requireSafe(Array.isArray(matches) && matches.length && matches.every(url =>
      typeof url === 'string' && url.startsWith(origin.slice(0,-1)) &&
      /^\/[a-zA-Z0-9_./~-]*\*?$/.test(url.slice(origin.length - 2)) &&
      new URL(url).href === url), 'Invalid or expanded host/path: ' + host)
    const site = {id: key, name, matches, origin, file: key + '-' + id + '.js'}
    const css = source[base + 'style.css'] || ''
    const js = source[base + 'index.js'] || ''
    requireSafe(css || js, 'Empty customization')
    checkCSS(css)
    requireSafe(!/\b(?:chrome|browser|navigator|location|window|globalThis|src|href|setAttribute)\b/.test(js),
      'Unexpected privileged or navigation API in site script')
    const bridge = host === 'www.youtube.com' && key === 'youtube'
      ? `const pagePath = () => location.pathname
         const linkAttribute = 'href'
         const watchHomeFilters = apply => {
           let revision = 0
           function refresh() {
             const request = ++revision
             chrome.runtime.sendMessage({action:'getHomeFilters'}).then(filters => {
               if (request === revision && filters) apply(filters)
             }).catch(() => {})
           }
           function changed(message, sender) {
             if (sender.id === chrome.runtime.id && message?.action === 'homeFiltersChanged') refresh()
           }
           const messages = chrome.runtime.onMessage
           messages.addListener(changed)
           refresh()
           return () => {
             revision++
             messages.removeListener(changed)
           }
         }
         const record = videos => {
           if (chrome.runtime?.id) chrome.runtime.sendMessage({action:'suggestions', videos}).catch(() => {})
         }`
      : ''
    output[site.file] = '(() => {\n' + source['extension/controller.js'] +
      '\nwatch(' + JSON.stringify(site) + ',' + JSON.stringify(css) + ', () => {\n' + bridge + '\n' + js + '\n})\n})()'
    sites.push(site)
  }
  output['registry.js'] = 'const BUILD = ' + JSON.stringify(id) + '\nconst SITES = ' + JSON.stringify(sites)
  const icons = {}
  if (source['scripts/icon.js']) {
    for (const size of [16, 32, 48, 128]) {
      icons[size] = 'smile-' + size + '.png'
      output[icons[size]] = smiley(size)
    }
  }
  output['manifest.json'] = JSON.stringify({
    manifest_version: 3, name: 'Chromex', version: '0.1.0',
    icons: icons[16] ? icons : undefined,
    action: {default_popup: 'popup.html', default_icon: icons[16] ? icons : undefined},
    background: {service_worker: 'worker.js'},
    permissions: ['storage','scripting','alarms'],
    optional_host_permissions: sites.map(site => site.origin),
    content_security_policy: {extension_pages: "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src https://i.ytimg.com/vi/; object-src 'none'"}
  }, null, 2)
  for (const [path, code] of Object.entries(output)) {
    if (path.endsWith('.js')) checkJS(path, code)
    if (path.endsWith('.css')) checkCSS(code)
    if (path.endsWith('.html')) requireSafe(!/\bon\w+\s*=|https?:|<iframe|javascript:/i.test(code), 'Unsafe popup')
  }
  output['build.json'] = JSON.stringify({id})
  return output
}
