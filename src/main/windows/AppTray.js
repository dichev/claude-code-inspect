import fs from 'node:fs'
import { app, Menu, Notification, Tray, nativeImage } from 'electron'
import tray from '../assets/tray.png?asset'
import tray2x from '../assets/tray@2x.png?asset'
import trayIco from '../assets/tray.ico?asset'
import { config } from '../config/ConfigFile.js'

const NAME = 'Claude Code Inspect'
const TRAY_NAME = process.platform === 'darwin' ? 'menu bar' : 'tray' // @macOS

// Keeps the app running after its window closes, behind a tray icon that shows it again, while the MCP tools are on and to
// be kept after a close: their server lives in the app, so quitting would cut Claude Code sessions off it. Otherwise a close quits.
// While the icon is up, closing the window only hides it, so what's on screen is still there when it comes back. The first
// such close says so (trayHintShown in config.json), or the app would look like it quit while it's still running.
// @linux a desktop with no tray (stock GNOME) shows no icon: launching the app again shows the window, whose File → Quit still quits.
export class AppTray {
  #window
  #tray = null

  constructor({ window }) {
    this.#window = window
  }

  get enabled() { return !!this.#tray }

  start() {
    // A quit has to get past the hidden window: app.quit() gives up when one refuses to close, and an update's install waits on it
    app.on('before-quit', () => this.#hide())
  }

  set(enabled) {
    if (enabled === this.enabled) return
    if (enabled) return this.#show()
    this.#hide()
    this.#window.closeIfHidden() // closed while the tools were still turning off: with no icon left, nothing would bring it back
  }

  #show() {
    this.#window.closeToTray = () => this.#hintOnce()
    this.#tray = new Tray(icon())
    this.#tray.setToolTip(`${NAME} - serving the MCP tools`)
    this.#tray.setContextMenu(Menu.buildFromTemplate([
      { label: `Open ${NAME}`, click: () => this.#window.focus() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]))
    // The menu is on the right button, so a click is free to show and hide the window. @macOS a click opens the menu instead
    if (process.platform !== 'darwin') this.#tray.on('click', () => this.#window.toggle())
  }

  #hide() {
    this.#window.closeToTray = null
    this.#tray?.destroy()
    this.#tray = null
  }

  #hintOnce() {
    if (config.read().trayHintShown) return
    config.save({ trayHintShown: true })
    const title = `${NAME} is still running`
    const body  = `It serves the MCP tools to Claude Code. Its ${TRAY_NAME} icon brings it back or quits it. To quit on close, turn MCP tools off.`
    if (Notification.isSupported()) new Notification({ title, body }).show()
  }
}

function icon() {
  if (process.platform === 'win32') return nativeImage.createFromPath(trayIco) // @windows of the PNGs Electron takes only the 1x, blurry on a scaled display
  // Both sizes are added by hand: Electron pairs tray.png with tray@2x.png by their names, which the build changes
  const image = nativeImage.createFromPath(tray)
  image.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(tray2x) })
  image.setTemplateImage(true) // @macOS the menu bar colors it itself
  return image
}
