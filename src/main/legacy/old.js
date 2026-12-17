// What the app was called on disk and in other apps' config as claude-discover (until 1.14)
import { homedir } from 'node:os'
import { join } from 'node:path'

export const OLD = {
  dataDir:      join(homedir(), '.claude-discover'),
  mcpName:      'claude-discover',
  shortcut:     'Claude Discover',
  proxyService: 'claude-discover-proxy',
  pingRoute:    '/claude-discover/ping',
  pingResponse: 'claude-discover-proxy',
  exitRoute:    '/claude-discover/exit',
}
