// Legacy moves over what the app left set up as claude-discover. These tests pin each step against fakes of the
// services it drives: the proxy swap (and its order with merging the old data dir), the MCP server, the status line, shortcuts.
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

const { tmp, dirs, env, uninstall, GLOBAL_PROXY } = await vi.hoisted(async () => {
  const [{ tmpdir }, { join }] = await Promise.all([import('node:os'), import('node:path')])
  const tmp = join(tmpdir(), `legacy-${process.pid}`)
  const dirs = { old: join(tmp, 'old'), new: join(tmp, 'new'), appData: join(tmp, 'appData'), desktop: join(tmp, 'desktop'), home: join(tmp, 'home') }
  const GLOBAL_PROXY = 'C:\\npm\\node_modules\\claude-code-inspect\\bin\\proxy.mjs'
  return { tmp, dirs, env: { mode: 'npm-global', statusLine: undefined, config: {}, proxyPath: GLOBAL_PROXY }, uninstall: vi.fn(async () => {}), GLOBAL_PROXY }
})

vi.mock('electron', () => ({ app: { getPath: name => dirs[name] } }))
vi.mock('../src/main/paths.js', () => ({
  CLAUDE_JSON: `${tmp}/.claude.json`,
  get PROXY_PATH() { return env.proxyPath },
  LAUNCH_MODES: { NPM_DEV: 'npm-dev', NPM_START: 'npm-start', NPX_TEMP: 'npx-temp', NPM_GLOBAL: 'npm-global' },
  get LAUNCH_MODE() { return env.mode },
}))
vi.mock('../src/main/legacy/old.js', async importOriginal => ({ OLD: { ...(await importOriginal()).OLD, dataDir: dirs.old } }))
vi.mock('../src/main/config/ConfigFile.js', () => ({ config: { dataDir: dirs.new, read: () => env.config, save: data => env.config = JSON.parse(JSON.stringify({ ...env.config, ...data })) } }))
vi.mock('../src/main/services/ClaudeSettings.js', () => ({ ClaudeSettings: class { get statusLine() { return env.statusLine } } }))
vi.mock('../src/main/services/LoginService.js', () => ({ LoginService: class { constructor({ name }) { this.uninstall = () => uninstall(name) } } }))
vi.mock('../src/main/services/switchers/McpSwitch.js', () => ({ claudeMcp: vi.fn(async () => {}) }))

import { Legacy } from '../src/main/legacy/Legacy.js'
import { mergeDir } from '../src/main/legacy/moveDataDir.js'
import { claudeMcp } from '../src/main/services/switchers/McpSwitch.js'

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
const read = file => fs.readFileSync(file, 'utf8')

// The old proxy answers its ping until it's sent to its exit route
function oldProxy({ running }) {
  vi.stubGlobal('fetch', vi.fn(async (url, { method } = {}) => {
    if (url.endsWith('/claude-discover/exit') && method === 'POST') running = false
    if (url.endsWith('/claude-discover/ping') && running) return new Response('claude-discover-proxy')
    throw new Error('ECONNREFUSED')
  }))
}

function fakeSwitchers({ proxy = { running: false, configured: false }, statusline = { installed: true }, activate = {} } = {}) {
  const calls = []
  return {
    calls, // the toggles, in order
    status:     vi.fn(async name => ({ proxy, statusline, mcp: {} })[name]),
    activate:   vi.fn(async name => { calls.push(`${name} on`); return activate[name]?.() ?? {} }),
    deactivate: vi.fn(async name => { calls.push(`${name} off`); return {} }),
  }
}

beforeEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
  Object.values(dirs).forEach(dir => fs.mkdirSync(dir, { recursive: true }))
  fs.writeFileSync(path.join(tmp, '.claude.json'), '{}')
  Object.assign(env, { mode: 'npm-global', statusLine: undefined, config: {}, proxyPath: GLOBAL_PROXY })
  oldProxy({ running: false })
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))


describe('mergeDir', () => {
  it('moves what the new dir lacks, appends logs to its own, and keeps its other files', () => {
    write(path.join(dirs.old, 'requests/a.requests.jsonl'), 'old-a\n')
    write(path.join(dirs.old, 'requests/b.requests.jsonl'), 'old-b\n')
    write(path.join(dirs.old, 'config.json'), '{"claudeDir":"D:/claude","keepInTray":true}')
    write(path.join(dirs.old, 'prices.current.json'), 'old-prices')
    write(path.join(dirs.old, 'proxy.error.log'), 'old-error\n')
    write(path.join(dirs.new, 'requests/a.requests.jsonl'), 'new-a\n')
    write(path.join(dirs.new, 'config.json'), '{"keepInTray":false}')
    write(path.join(dirs.new, 'prices.current.json'), 'new-prices')

    mergeDir(dirs.old, dirs.new)

    expect(read(path.join(dirs.new, 'requests/a.requests.jsonl'))).toBe('new-a\nold-a\n') // the old proxy's last records, after what was moved before
    expect(read(path.join(dirs.new, 'requests/b.requests.jsonl'))).toBe('old-b\n')
    expect(read(path.join(dirs.new, 'config.json'))).toBe('{"keepInTray":false}')
    expect(read(path.join(dirs.new, 'prices.current.json'))).toBe('new-prices')
    expect(read(path.join(dirs.new, 'proxy.error.log'))).toBe('old-error\n')
    expect(fs.existsSync(dirs.old)).toBe(false)
  })

  it('skips a missing dir', () => {
    fs.rmSync(dirs.old, { recursive: true })
    expect(() => mergeDir(dirs.old, dirs.new)).not.toThrow()
  })
})


describe('proxy', () => {
  it('swaps a running old proxy for this app\'s, after merging what it wrote last', async () => {
    oldProxy({ running: true })
    write(path.join(dirs.old, 'requests/a.requests.jsonl'), 'last\n')
    let merged, servedWhenOff
    const proxy = () => { merged = !fs.existsSync(dirs.old); return {} }
    const switchers = fakeSwitchers({ proxy: { running: false, configured: true }, activate: { proxy } })
    switchers.deactivate.mockImplementationOnce(async name => { switchers.calls.push(`${name} off`); servedWhenOff = uninstall.mock.calls.length === 0; return {} })

    await new Legacy({ switchers }).migrate()

    expect(uninstall).toHaveBeenCalledWith('claude-discover-proxy')
    expect(switchers.calls).toEqual(['proxy off', 'proxy on'])
    expect(servedWhenOff).toBe(true) // the old one still serves the sessions that haven't seen the change yet
    expect(merged).toBe(true)
  })

  it.each([
    ['in place of a running old one',             { old: true }],
    ['with nothing on the port',                  {}],
    ['in place of its own in the old package',    { own: true }],
  ])('leaves capture off when this app\'s proxy fails to start %s', async (_when, { old = false, own = false }) => {
    oldProxy({ running: old })
    env.config = { ranInOldPackage: own }
    const switchers = fakeSwitchers({ proxy: { running: own, configured: true }, activate: { proxy: () => ({ error: 'offline' }) } })
    await new Legacy({ switchers }).migrate()
    expect(switchers.calls).toEqual(['proxy off', 'proxy on', 'proxy off'])
  })

  it('swaps a configured proxy that isn\'t answering, as the update removed the file its service runs', async () => {
    const switchers = fakeSwitchers({ proxy: { running: false, configured: true } })
    await new Legacy({ switchers }).migrate()
    expect(uninstall).toHaveBeenCalledWith('claude-discover-proxy')
    expect(switchers.activate).toHaveBeenCalledWith('proxy')
  })

  it('re-registers this app\'s own once it no longer runs from inside the old package, sending nothing to the old routes', async () => {
    const switchers = fakeSwitchers({ proxy: { running: true, configured: true } })
    env.proxyPath = 'C:\\npm\\node_modules\\claude-discover\\node_modules\\claude-code-inspect\\bin\\proxy.mjs'
    await new Legacy({ switchers }).migrate()
    expect(switchers.activate).not.toHaveBeenCalledWith('proxy') // where it runs from now

    env.proxyPath = GLOBAL_PROXY
    await new Legacy({ switchers }).migrate()
    expect(switchers.calls).toEqual(['proxy off', 'proxy on'])
    expect(fetch).not.toHaveBeenCalled()
    expect(env.config.ranInOldPackage).toBeUndefined()
  })

  it.each([
    ['capture is off',                         { running: false, configured: false }],
    ['this app\'s proxy already serves the port', { running: true, configured: true }],
  ])('leaves it alone when %s', async (_why, proxy) => {
    const switchers = fakeSwitchers({ proxy })
    await new Legacy({ switchers }).migrate()
    expect(uninstall).not.toHaveBeenCalled()
    expect(switchers.calls).toEqual([])
  })

  it('sends nothing to the port this app\'s proxy serves, as it would forward the old ping upstream', async () => {
    await new Legacy({ switchers: fakeSwitchers({ proxy: { running: true, configured: true } }) }).migrate()
    expect(fetch).not.toHaveBeenCalled()
  })
})


describe('MCP server', () => {
  it('registers it under the new name in place of the old one', async () => {
    fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ mcpServers: { 'claude-discover': { url: 'http://127.0.0.1:41415/mcp' } } }))
    const switchers = fakeSwitchers()
    await new Legacy({ switchers }).migrate()
    expect(claudeMcp).toHaveBeenCalledWith('remove', '--scope', 'user', 'claude-discover')
    expect(switchers.calls).toEqual(['mcp off', 'mcp on'])
  })

  it('keeps the old entry when the new one fails', async () => {
    fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ mcpServers: { 'claude-discover': { url: 'http://127.0.0.1:41415/mcp' } } }))
    const switchers = fakeSwitchers({ activate: { mcp: () => ({ error: 'Port 41415 is taken' }) } })
    await new Legacy({ switchers }).migrate()
    expect(claudeMcp).not.toHaveBeenCalled()
  })

  it('leaves the registration alone without an old entry', async () => {
    const switchers = fakeSwitchers()
    await new Legacy({ switchers }).migrate()
    expect(claudeMcp).not.toHaveBeenCalled()
    expect(switchers.calls).toEqual([])
  })
})


describe('status line', () => {
  it.each([
    ['the old install', 'C:\\npm\\node_modules\\claude-discover\\bin\\claude\\statusline.mjs'],
    ['the copy the old install depends on', '/usr/lib/node_modules/claude-discover/node_modules/claude-code-inspect/bin/claude/statusline.mjs'],
  ])('re-points one inside %s', async (_where, script) => {
    env.statusLine = { command: `node "${script}"` }
    const switchers = fakeSwitchers()
    await new Legacy({ switchers }).migrate()
    expect(switchers.calls).toEqual(['statusline off', 'statusline on'])
  })

  it.each([
    ['a checkout', 'D:\\AI\\claude-discover\\bin\\claude\\statusline.mjs'],
    ['the user\'s own script', '$HOME/.claude/statusline.mjs'],
  ])('leaves %s', async (_what, script) => {
    env.statusLine = { command: `node "${script}"` }
    const switchers = fakeSwitchers()
    await new Legacy({ switchers }).migrate()
    expect(switchers.calls).toEqual([])
  })
})


describe('shortcuts', () => {
  const startMenu = () => path.join(dirs.appData, 'Microsoft/Windows/Start Menu/Programs')
  const shortcuts = () => [startMenu(), dirs.desktop].flatMap(dir => fs.readdirSync(dir).map(name => path.join(path.basename(dir), name)))

  function onWindows(run) {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    return run().finally(() => Object.defineProperty(process, 'platform', platform))
  }

  beforeEach(() => {
    for (const dir of [startMenu(), dirs.desktop]) {
      write(path.join(dir, 'Claude Discover.lnk'), '')
      write(path.join(dir, 'Claude Discover (local).lnk'), '')
    }
  })

  it.each([
    ['npm-global', ['Programs/Claude Discover (local).lnk', 'desktop/Claude Discover (local).lnk']],
    ['npm-start',  ['Programs/Claude Discover.lnk', 'desktop/Claude Discover.lnk']],
    ['npm-dev',    ['Programs/Claude Discover (local).lnk', 'Programs/Claude Discover.lnk', 'desktop/Claude Discover (local).lnk', 'desktop/Claude Discover.lnk']],
  ])('%s removes only the old ones of its kind, which it writes again', async (mode, left) => {
    env.mode = mode
    await onWindows(() => new Legacy({ switchers: fakeSwitchers() }).migrate())
    expect(shortcuts().map(p => p.replaceAll('\\', '/')).sort()).toEqual(left)
  })
})


it('leaves everything as it is under npx', async () => {
  env.mode = 'npx-temp'
  oldProxy({ running: true })
  write(path.join(dirs.old, 'config.json'), '{}')
  const switchers = fakeSwitchers({ proxy: { running: false, configured: true } })
  await new Legacy({ switchers }).migrate()
  expect(uninstall).not.toHaveBeenCalled()
  expect(switchers.calls).toEqual([])
  expect(fs.existsSync(dirs.old)).toBe(true)
})
