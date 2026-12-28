# CLAUDE.md

An Electron desktop app that reads **your local Claude Code data** and shows it as a timeline: sessions, conversations, token usage/cost, and (optionally) the raw API traffic captured by a bundled local proxy. Everything is local — no API keys, no telemetry. Published to npm as `claude-code-inspect` (`npx claude-code-inspect`).

Developed on Windows; macOS and Linux are also supported.

## Commands

```bash
npm run dev           # electron-vite dev — hot reload, renderer on :5555, CDP on :9333 (kills a dev already holding them)
npm run build         # electron-vite build → out/{main,preload,renderer}
npm start             # run the built app (electron .)
npm test              # vitest run --reporter=tree
npm run test:live     # same + the live passes (real ~/.claude vs ccusage, LiteLLM prices) — gates publish:patch
npm run lint          # eslint . — must pass after every change (style rules live in eslint.config.js)
npm run proxy         # run the capture proxy standalone (bin/proxy.mjs --restart)
npm run smoke:local   # npm pack + launch the tarball via npx (npx cache, no shortcuts)
npm run smoke:global  # npm pack + npm i -g the tarball and launch it (npm uninstall -g claude-code-inspect after)
```

- One test file: `npx vitest run test/<name>.test.js`; one test: add `-t "part of its name"`.
- `npm test` is not a quick offline run: `prod-build.test.js` runs `npm pack` (needs git) and `ccusage-diff.test.js` shells out to `npx ccusage@latest` — run single files while iterating.

To verify token/cost math against `ccusage` (must match to the cent — pin UTC on both sides):
```bash
node test/scripts/usage.mjs monthly --timezone UTC
npx ccusage claude monthly -z UTC
```

## File structure

Every `src/` folder is listed; files are left out. Not a hard constraint — restructure when it serves the code, just update this tree.

```
.
├── bin/                            standalone scripts, no imports from src/
│   └── claude/                     the installed statusLine command
├── legacy/claude-discover/         the old npm name's last release: a package that only launches this one (`npm publish` from its folder)
├── src/
│   ├── main/                       main process: entry point, app wiring & menu (Application), path resolution
│   │   ├── assets/                 the app's icon (macOS has its own) and the tray's, each an SVG with the images rendered from it; appIcon.js picks the platform's
│   │   ├── config/                 the app's own config: ConfigFile (~/.claude-code-inspect/config.json) + pricing seed
│   │   ├── legacy/                 moves over what the app left set up as claude-discover, its name until 1.14
│   │   ├── mcp/                    the MCP server other Claude Code sessions read sessions through (tools/: one class each, its reply's template beside it as .md)
│   │   ├── requests/               API-request reading & parsing (the proxy's log + the transcript's own request records)
│   │   ├── services/               backend services + the StatusBar switchers (switchers/)
│   │   ├── sessions/               transcript scanning, caching, parsing & reading (usage/: what a reply bills)
│   │   └── windows/                the app window + the tray icon it hides to
│   ├── preload/                    contextBridge preload (main window)
│   ├── shared/                     pure helpers both main and renderer import (tokenizer/: offline Claude token counts)
│   └── renderer/
│       ├── agent/                  AI agent hook (analyze + ask), output + prompt templates
│       ├── assets/                 images imported by the UI
│       ├── mcp/                    the MCP tools debug panel (View → MCP tools)
│       ├── projects/               the project tabs atop the window, filtering the timeline and the list
│       ├── sessions/               session list + detail views (Conversation/Instructions/JSONL/Requests tabs) + the summary's parts (context/, events/, spend/) + what counts as an instruction, for the Instructions tab (instructions/)
│       ├── timeline/               period views (Daily/Weekly/Monthly) + the work-hours band
│       ├── ui/                     generic primitives + the status bar
│       ├── usage/                  what /usage says is using the plan's limits, shown in the empty detail pane
│       └── utils/                  shared hooks & helpers
└── test/                           Vitest suites + fixtures
    └── scripts/                    repo-only CLIs, never shipped in the npm tarball
```

## Architecture

Three-process Electron split:

- **`src/main/`** — all disk and network access.
- **`src/preload/`** — renderers↔main API surface (`window.api`); every IPC channel is registered in `src/main/Application.js`. The preload is sandboxed, so it must stay a single self-contained CommonJS file — no cross-file imports.
- **`src/renderer/`** — runs under a strict CSP, so anything that would need a remote fetch or an inline script will break the app.

Four independent data sources feed the UI; the comment atop each class named here explains what its source logs and the quirks of reading it:

1. **Session transcripts** — `<CLAUDE_DIR>/projects/**/*.jsonl`, read by the session scanning pipeline below (the API requests they log by `TranscriptInstructions` and `McpTools`).
2. **Captured API requests** — `~/.claude-code-inspect/requests/<sessionId>.requests.jsonl`, written by `bin/proxy.mjs` and read by `RequestFile`.
3. **Model prices** — `src/main/config/prices.seed.json` and `~/.claude-code-inspect/prices.current.json`, read by `Pricing`.
4. **Debug logs** — `<CLAUDE_DIR>/debug/<sessionId>.txt`, read by `McpDebugLog`.

Everything is date-scoped:

- The renderer requests one period at a time and the backend returns sessions only for it — neither side handles multi-day ranges.
- The one exception is a transcript opened from a file (Ctrl+O, or dropped on the window): the detail pane shows it on its own, outside the timeline and the list.

Paths are centralized in `src/main/paths.js` (Claude side) and `bin/proxy.config.js` (proxy side; shared by `bin/` and `src/main/`, deliberately not by the renderer).

### Session scanning pipeline

`SessionsScanner` (walk + watch) → `SessionFile` (stream lines) → `SessionParser` (fold into a meta) → `MetaCache` → `SessionsReader` (dedup, pricing: a period's sessions, a transcript's records) → `SessionsService` (the window's period and opened file, IPC updates).

Token totals must match `ccusage` to the cent:

- Each stage has rules the totals depend on, commented where they're enforced: no directory pruned from the walk, resumed and branched ids counted once, a streamed reply counted by its growth, re-logged records, whole-file parsing, period edges.
- Before changing what's counted, read `SessionsScanner`, `SessionParser` and `SessionsReader`.
- After changing it, run the usage check above.

### Add-ons

Optional features, secondary to the core timeline.

- Hard rule for the proxy: **capture must never fail, delay, or alter a request**.
- The switchable ones are a class in `src/main/services/switchers/`, toggled from the StatusBar.
- Each is explained atop its own file: the capture proxy (`bin/proxy.mjs`, `LoginService`), plan limits (`RateLimits`, `UsageInsights`), statusline, MCP tools, Claude settings, Claude dir, deep links, the tray, shortcuts and auto update (`src/main/updater.js`).

### Dev-only bits

`src/main/debug.js`:

- Is imported only in dev and must compile entirely out of the production bundle (a test asserts it).
- Opens the CDP port `9333` that `.mcp.json`'s playwright server attaches to.
- Uses a separate `userData` profile so dev and the packaged app don't fight.

Running the dev app:

- Only the profile is separate: the StatusBar switches still change the real Claude config (`settings.json`, the proxy's login service) — don't toggle them as a side effect of testing something else.
- A restart from inside the app can't relaunch it (electron-vite's server dies with Electron) — stop and re-run `npm run dev`.

## Code Conventions

- In `package.json`, `dependencies` holds only what the installed app loads from `node_modules`, at exact versions: npm ignores our lock on a user's computer and would download newer ones we haven't tried. Everything else is bundled by the build and goes in `devDependencies`
- **Backend (`src/main/`) is OOP** — every service/module is a class
- **Frontend (`src/renderer/`) is functional** — function components, hooks for state, shared logic in custom hooks
- The React Compiler (the plugin's Rust port) memoizes the renderer — don't add `memo`/`useMemo`/`useCallback` by hand, except `memo` on a component rendered in a list's loop (the compiler doesn't cache per item)
- Renderer never imports from `bin/` or `src/main/`; the only channel is `window.api` (`src/shared/` pure helpers excepted)
- Main imports from `src/renderer/` only through `src/main/mcp/sessions/fromRenderer.js`, and only pure modules of how sessions read on screen (eslint enforces the one file)
- Every markdown surface renders through `ui/Markdown.jsx` — never instantiate ReactMarkdown directly
- `MarkdownSession.js` duplicates fields from `ConversationView.jsx`/`SessionSummary.jsx` by hand — changing either means updating it too
- IPC channel names are `namespace:kebab-case-action` (e.g. `sessions:read-requests`)
- Align consecutive `use*` hook declarations so the `=` signs line up in a column
- Comments are clean single lines that explain *why* (races, platform quirks, billing subtleties), not *what*
- A feature's quirks and the reasons behind them go in a comment atop its class, not in this file, which only maps where things are
- Tag OS-specific fixes with a `// @windows`, `// @macOS` or `// @linux` comment
- No typecheck configured

## UI testing / debugging

**Ask before running Playwright UI testing** — don't drive the app via Playwright MCP unless the user has confirmed.

React DevTools is off in dev by default (it slows the UI); when you need it, start dev with `REACT_DEVTOOLS=1 npm run dev`.
