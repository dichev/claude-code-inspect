// AppTray keeps the app running behind a tray icon: while the icon is up the window hides on close. These tests pin that
// it's up only while turned on, that the icon leads back to the window, and that a quit always gets through.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { saved, trays, hints } = vi.hoisted(() => ({ saved: {}, trays: [], hints: [] }))
vi.mock('../src/main/config/ConfigFile.js', () => ({ config: { read: () => saved, save: data => Object.assign(saved, data) } }))
// the icon's files are paths only the build makes real
vi.mock('node:fs', () => ({ default: { readFileSync: () => Buffer.alloc(0) } }))
vi.mock('electron', () => ({
  app: { on: vi.fn(), quit: vi.fn() },
  Menu: { buildFromTemplate: items => items },
  Notification: class { static isSupported() { return true } constructor(hint) { this.hint = hint } show() { hints.push(this.hint) } },
  nativeImage: { createFromPath: () => ({ addRepresentation() {}, setTemplateImage() {} }) },
  Tray: class {
    handlers = {}
    constructor() { trays.push(this) }
    setToolTip() {}
    setContextMenu(menu) { this.menu = menu }
    on(event, handler) { this.handlers[event] = handler }
    destroy() { trays.splice(trays.indexOf(this), 1) }
  },
}))

import { app } from 'electron'
import { AppTray } from '../src/main/windows/AppTray.js'

// the app as launched with the MCP tools on
function launch() {
  const window = { focus: vi.fn(), toggle: vi.fn(), closeIfHidden: vi.fn(), closeToTray: null }
  const tray = new AppTray({ window })
  tray.start()
  tray.set(true)
  return { tray, window }
}

beforeEach(() => {
  vi.clearAllMocks()
  delete saved.trayHintShown
  trays.length = 0
  hints.length = 0
})

describe('AppTray', () => {
  it('hides the window on close only while on, with one icon however often it is turned on', () => {
    const { tray, window } = launch()
    tray.set(true)
    expect([!!window.closeToTray, trays.length]).toEqual([true, 1])

    tray.set(false)
    expect([window.closeToTray, trays.length]).toEqual([null, 0])
  })

  it('leaves no hidden window behind when turned off, but never closes one during a quit', () => {
    const { tray, window } = launch()
    tray.set(false)
    expect(window.closeIfHidden).toHaveBeenCalledTimes(1)
    tray.set(false) // the MCP switch undone on quit, its window already gone
    expect(window.closeIfHidden).toHaveBeenCalledTimes(1)
  })

  it('shows or hides the window on a click of the icon, and only opens it from the menu', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true }) // @macOS a click opens the menu, so it isn't listened for
    try {
      const { window } = launch()
      trays[0].handlers.click()
      expect(window.toggle).toHaveBeenCalledTimes(1)
      trays[0].menu.find(item => item.label?.startsWith('Open')).click()
      expect(window.focus).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('says it is still running on the first close only, on this launch and the next', () => {
    launch().window.closeToTray()
    launch().window.closeToTray()
    expect(hints).toHaveLength(1)
    expect(hints[0].title).toMatch(/still running/)
  })

  it('lets a quit through: its menu quits for real, and a quit under way stops hiding the window', () => {
    const { window } = launch()
    trays[0].menu.find(item => item.label === 'Quit').click()
    expect(app.quit).toHaveBeenCalled()
    app.on.mock.calls.find(([event]) => event === 'before-quit')[1]()
    expect([window.closeToTray, trays.length]).toEqual([null, 0])
  })
})
