#!/usr/bin/env node
// `claude-discover` and `npx claude-discover` run the renamed app, with its arguments: a global install of it once there's one
// (its updates go there), else the copy this package depends on
import { existsSync } from 'node:fs'

console.error('claude-discover is now claude-code-inspect: run it as `claude-code-inspect`, or `npx claude-code-inspect`.')
const installed = new URL('../../claude-code-inspect/bin/claude-code-inspect.mjs', import.meta.url)
await import(existsSync(installed) ? installed : 'claude-code-inspect/bin/claude-code-inspect.mjs')
