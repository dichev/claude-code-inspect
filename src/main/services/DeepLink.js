// Opens claude-code-inspect://session?id=<sessionId>&date=<yyyy-MM-dd> links from other apps.
// Routing is shared; only the scheme registration is OS-specific.
//
// @windows  registered on every launch (#register) — the link arrives in a second launch's argv
//           reg delete "HKCU\Software\Classes\claude-code-inspect" /f   # unregister
// @macOS    declared by the app's own bundle (updater.js) and claimed from inside it (#register) — the link arrives
//           as an `open-url` event; none under npx or dev, which run npm's bare Electron, and only a bundle owns a scheme
// @linux    declared by the app's menu entry (updater.js) and claimed for it (#register) — the link arrives in a second
//           launch's argv; none under npx or dev, which write no entry

import { EventEmitter } from 'node:events'
import { app } from 'electron'
import { LAUNCH_MODE, LAUNCH_MODES } from '../paths.js'
import { updater } from '../updater.js'


export const SCHEME = 'claude-code-inspect'

export class DeepLink extends EventEmitter {
  #pending = null
  #live    = false // the renderer has pulled the cold-start link, so later links can be pushed to it

  // Call in the first instance before app.whenReady(), so cold-start URLs can be parked,
  // and after updater.createShortcuts(), which on @linux names the menu entry that links open.
  activate() {
    app.on('open-url', (e, url) => { e.preventDefault(); this.#deliver(findTarget([url])) }) // @macOS
    this.#register()
    this.#pending = findTarget(process.argv)
    return this
  }

  open(target) {
    if (target) this.emit('open', target)
  }

  takePending() {
    this.#live = true
    const target = this.#pending
    this.#pending = null
    return target
  }

  // @macOS Launch Services reuses the running bundle instead of launching a second process, so links
  // come as events — and a cold-start one fires before the renderer exists, hence the park.
  #deliver(target) {
    if (!target) return
    if (this.#live) this.emit('open', target)
    else this.#pending = target
  }

  // Rewritten on every launch — idempotent, and the last launched install or checkout wins.
  #register() {
    if (LAUNCH_MODE === LAUNCH_MODES.NPX_TEMP) return // an npx cache dir is deleted later — registering it leaves a dead handler
    if (process.platform === 'win32') app.setAsDefaultProtocolClient(SCHEME, process.execPath, [app.getAppPath()])
    if (updater.inBundle) app.setAsDefaultProtocolClient(SCHEME) // @macOS on npm's Electron it would claim the links for Electron
    if (process.platform === 'linux' && LAUNCH_MODE !== LAUNCH_MODES.NPM_DEV) app.setAsDefaultProtocolClient(SCHEME)
  }
}

// Only the query params are read. The `session` host is there to make the link readable, but it's
// not matched — Windows hands it to us rewritten as `session/`, so matching it would need both forms.
export function findTarget(argv) {
  const link = URL.parse(argv.find(a => a.startsWith(`${SCHEME}://`)) ?? '') // null when absent or unreadable
  const id = link?.searchParams.get('id')
  return id ? { id, date: link.searchParams.get('date') } : null
}
