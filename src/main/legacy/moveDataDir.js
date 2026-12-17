// Imported first by main.js, so claude-discover's data dir is moved before paths.js reads the config in it.
import fs from 'node:fs'
import { join } from 'node:path'
import { launchMode, LAUNCH_MODES } from 'electron-update-from-npm/launch-mode'
import { config } from '../config/ConfigFile.js'
import { OLD } from './old.js'

const npx = launchMode(import.meta.dirname, { dev: import.meta.env?.DEV }) === LAUNCH_MODES.NPX_TEMP // a tryout leaves an installed claude-discover as it is
if (!npx) moveDataDir()

export function moveDataDir() {
  try { mergeDir(OLD.dataDir, config.dataDir) }
  catch (err) { console.warn(`[legacy] ${OLD.dataDir} not moved yet:`, err.message) }
}

// Moves what's left in `from` into `to`: logs are appended to this app's copy of them, any other file already here is the newer
// one. What can't be moved yet (a file held open) stays for the next launch.
export function mergeDir(from, to) {
  if (!fs.existsSync(from)) return
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const [src, dest] = [join(from, entry.name), join(to, entry.name)]
    try {
      if (!fs.existsSync(dest)) {
        fs.renameSync(src, dest)
      } else if (entry.isDirectory()) {
        mergeDir(src, dest)
      } else if (/\.(jsonl|log)$/.test(entry.name)) {
        const merging = `${src}.merging` // a locked file fails here, before it's appended, so a retry can't append it twice
        fs.renameSync(src, merging)
        fs.appendFileSync(dest, fs.readFileSync(merging))
        fs.rmSync(merging)
      } else {
        fs.rmSync(src)
      }
    } catch (err) { console.warn(`[legacy] ${src} not moved yet:`, err.message) }
  }
  try { fs.rmdirSync(from) } catch {} // not empty: something failed above
}
