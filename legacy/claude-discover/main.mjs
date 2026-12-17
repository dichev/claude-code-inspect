// Electron's entry for this folder: a shortcut or taskbar pin to claude-discover, which ran Electron on it, opens the renamed app
// (a global install of it once there's one, as bin/claude-discover.mjs does)
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'

const installed = fileURLToPath(new URL('../claude-code-inspect', import.meta.url))
const appDir = existsSync(installed) ? installed : dirname(fileURLToPath(import.meta.resolve('claude-code-inspect/package.json')))
spawn(process.execPath, [appDir, ...process.argv.slice(2)], { detached: true, stdio: 'ignore' }).unref()
app.quit()
