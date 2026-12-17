// This app was claude-discover until 1.14. Each launch moves over what that name left set up (its proxy service, MCP server,
// status line path and shortcuts; moveDataDir.js its data), so an update from it carries on as before; each step is a no-op once done.
// A switch it left on is turned off, then on again, so it's set up afresh and running Claude Code sessions see its settings change.
// claude-discover's last release is a package that launches this one (legacy/claude-discover). Delete this folder,
// its imports and that package together, once the old name is retired.
import fs from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { config } from '../config/ConfigFile.js'
import { ClaudeSettings } from '../services/ClaudeSettings.js'
import { LoginService } from '../services/LoginService.js'
import { claudeMcp } from '../services/switchers/McpSwitch.js'
import { CLAUDE_JSON, LAUNCH_MODE, LAUNCH_MODES, PROXY_PATH } from '../paths.js'
import { PROXY_URL } from '../../../bin/proxy.config.js'
import { moveDataDir } from './moveDataDir.js'
import { OLD } from './old.js'

const sleep = ms => new Promise(r => setTimeout(r, ms))

export class Legacy {
  #switchers

  constructor({ switchers }) {
    this.#switchers = switchers
  }

  async migrate() {
    if (LAUNCH_MODE === LAUNCH_MODES.NPX_TEMP) return // a tryout leaves an installed claude-discover as it is
    // Run from the copy claude-discover's last release depends on, what the switches set up points in there
    const inside = inOldPackage(PROXY_PATH)
    const { ranInOldPackage } = config.read()
    if (inside && !ranInOldPackage) config.save({ ranInOldPackage: true })
    if (!inside && ranInOldPackage) config.save({ ranInOldPackage: undefined })
    const steps = [
      () => this.#moveProxy(ranInOldPackage && !inside),
      () => this.#moveMcp(),
      () => this.#repairStatusline(),
      () => this.#removeShortcuts(),
    ]
    for (const step of steps) {
      try { await step() } catch (err) { console.warn('[legacy]', err.message) }
    }
  }

  // Swaps the old proxy for this app's, on the same port. Also when settings.json points at the port and nothing answers (the update
  // removed the file the old service runs), or when ours may run from inside the old package (`movedOut`: it ran from there till
  // now), which may be uninstalled any time. Turned off first, so running sessions go straight to the API during the swap.
  async #moveProxy(movedOut) {
    const { running, configured } = await this.#switchers.status('proxy')
    if (running ? !movedOut : !configured && !await oldProxyAnswers()) return
    await this.#switchers.deactivate('proxy')
    if (!running) await stopOldProxy() // never with ours on the port: it would forward the old routes upstream
    moveDataDir() // the old proxy's last records, before this app's appends after them
    const { error } = await this.#switchers.activate('proxy')
    if (!error) return
    console.warn('[legacy] proxy not moved:', error)
    await this.#switchers.deactivate('proxy') // in case the first one failed too: a dead port would fail every Claude Code request
  }

  async #moveMcp() {
    const servers = JSON.parse(fs.readFileSync(CLAUDE_JSON, 'utf8')).mcpServers ?? {}
    if (!(OLD.mcpName in servers)) return
    await this.#switchers.deactivate('mcp')
    const { error } = await this.#switchers.activate('mcp')
    if (error) return console.warn('[legacy] MCP server not moved:', error) // the old entry is kept, at the same address
    await claudeMcp('remove', '--scope', 'user', OLD.mcpName)
  }

  // One pointing into a claude-discover npm install: the update replaced it, or this app now runs from its own install
  async #repairStatusline() {
    const script = /"([^"]+)"/.exec(new ClaudeSettings().statusLine?.command ?? '')?.[1]
    if (!inOldPackage(script) || !(await this.#switchers.status('statusline')).installed) return
    await this.#switchers.deactivate('statusline')
    const { error } = await this.#switchers.activate('statusline')
    if (error) console.warn('[legacy] status line not repaired:', error)
  }

  // Only those of this launch's kind, the ones createShortcuts writes again under the new name (none in dev)
  #removeShortcuts() {
    if (LAUNCH_MODE === LAUNCH_MODES.NPM_DEV) return
    const name = LAUNCH_MODE === LAUNCH_MODES.NPM_START ? `${OLD.shortcut} (local)` : OLD.shortcut
    const paths = {
      win32:  [join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs'), app.getPath('desktop')].map(dir => join(dir, `${name}.lnk`)),
      darwin: [join(app.getPath('home'), 'Applications', `${name}.app`)],
    }[process.platform] ?? []
    for (const path of paths) {
      fs.rmSync(path, { recursive: true, force: true })
    }
  }
}

const inOldPackage = path => /[\\/]node_modules[\\/]claude-discover[\\/]/.test(path ?? '')

async function stopOldProxy() {
  await new LoginService({ name: OLD.proxyService, command: [] }).uninstall()
  await fetch(`${PROXY_URL}${OLD.exitRoute}`, { method: 'POST', signal: AbortSignal.timeout(1000) }).catch(() => {})
  for (let i = 0; i < 40 && await oldProxyAnswers(); i++) {
    await sleep(200)
  }
}

async function oldProxyAnswers() {
  try {
    const res = await fetch(`${PROXY_URL}${OLD.pingRoute}`, { signal: AbortSignal.timeout(1000) })
    return res.ok && (await res.text()) === OLD.pingResponse
  } catch { return false }
}
