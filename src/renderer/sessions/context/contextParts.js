import { countTokens } from '../../../shared/tokenizer/claudeTokenizer.js'
import { toolPrefix } from '../../../shared/listings.js'
import { contextSize } from '../../../shared/usage.js'
import { blockTokens, contextTokens, groupOf, groupTurns, rowIndex } from '../view/transcript.js'
import { blockView, humanize } from '../view/labels.js'
import { contextHeld, messageKind } from './contextHeld.js'
import { blockParts, fitTo } from './blockParts.js'
import { totalsBy } from './totalsBy.js'

// Claude Desktop's categories, in a fixed order so the rows stay put. Its System tools is smaller and its Messages larger by Skills:
// /context takes them out of the tool definitions, though the listing is sent as a message; here each row counts what it holds
const CATEGORIES = {
  messages: 'Messages', systemTools: 'System tools', prompt: 'System prompt', memory: 'Memory files', skills: 'Skills',
  mcpTools: 'MCP tools', mcp: 'MCP server instructions',
}
const ORDER = Object.keys(CATEGORIES)

// The MCP server of a tool name (mcp__<server>__<tool>)
const mcpServer = name => name.match(/^mcp__(.+?)__/)?.[1]

const plugin = name => name.match(/^([\w.-]+):/)?.[1]

// A System row block's category, with the kind of Messages it counts as where Claude Desktop has no row for it (see messageKind)
function place(b) {
  const kind  = messageKind(b)
  const group = groupOf(b)
  return kind ? ['messages', kind] : [group === 'tools' ? 'systemTools' : group] // system ones until their names say MCP
}

// A System row block as the breakdown counts it: its category, its name and listed items
const contextUnit = b => {
  const [key, kind] = place(b)
  if (b.type === 'attachment') return { b, key, name: kind ?? humanize(b.attachment.type), items: blockView(b).items ?? [] }
  const { it } = b
  return { b, key, name: kind ?? (it.name ? `${it.name}${it.memory_type ? ` (${it.memory_type})` : ''}` : it.file_path), items: it.items ?? [] }
}

// Where a listed item counts: an MCP tool under its server (by the name its instructions give, see `servers`), a namespaced
// skill (plugin:skill) under its namespace
function itemPlace(unit, name, servers) {
  if (unit.key === 'messages') return ['messages', unit.name]
  if (unit.key === 'mcp') return ['mcp', name]
  if (unit.key === 'systemTools') {
    const server = mcpServer(name)
    return server ? ['mcpTools', servers.get(server) ?? server] : ['systemTools', name]
  }
  const from = plugin(name)
  return [unit.key, from ?? 'Built-in & user']
}

// Messages' size split by kind: the System rows' own kinds (`listed`), then an estimate of the `conversation` the context holds (see
// blockParts). Past the size it scales down to fit; short of it the rest stays unsplit: what the API adds itself, earlier periods,
// encrypted thinking
function messageParts(conversation, size, listed) {
  const sums = new Map(listed)
  for (const { t, b } of conversation) {
    for (const { kind, tokens } of blockParts(t, b)) {
      sums.set(kind, (sums.get(kind) ?? 0) + tokens)
    }
  }
  const [fitted, rest] = fitTo(size, [...sums.values()])
  const list = [...sums.keys()].map((name, i) => ({ name, tokens: fitted[i] })).filter(c => c.tokens > 0).sort((a, b) => b.tokens - a.tokens)
  if (rest > 0) list.push({ name: 'API overhead & unsplit', tokens: rest })
  return list
}

// The conversation row `at` (its first turn's uuid): its group of turns and the index of its last one
function rowOf(turns, at) {
  const groups = groupTurns(turns)
  const group  = groups[rowIndex(groups, at)]
  return group && { group, end: turns.indexOf(group.turns.at(-1)) } // a group's turns run in order
}

// When the conversation row `at` ends: the time of the next turn, the row taking in all of a reply's streamed lines. null: it's the last.
// A compaction's row is read before it, as its context is
export function rowUntil(turns, at) {
  const row = rowOf(turns, at)
  if (row?.group.kind === 'compact' && row.group.turns[0].ts != null) return row.group.turns[0].ts
  return row ? turns.slice(row.end + 1).find(t => t.ts != null)?.ts ?? null : null
}

// The context holding the conversation row `at` as { turns, size }: the next request's, or the one a compaction before it cut (its own
// row's too), or where a rewind dropped the row, the last request before the rewind. null: no request since, the context now
export function contextAt(turns, at) {
  const row = rowOf(turns, at)
  if (!row) return null
  const before  = (i, size) => ({ turns: turns.slice(0, i), size })
  const latest  = Math.max(...row.group.turns.map(t => t.ts ?? 0))
  const dropped = rewind => rewind && (rewind.since == null || latest >= rewind.since)
  const own = row.group.kind === 'compact' && row.group.turns[0].blocks[0].preTokens
  if (own) return before(turns.indexOf(row.group.turns[0]), own)
  for (let i = row.end + 1; i < turns.length; i++) {
    const t = turns[i]
    if (t.role === 'compact' && t.blocks[0].preTokens) return before(i, t.blocks[0].preTokens)
    // only where the rewind dropped the row; a request from before a compaction didn't hold what came after it
    const last = dropped(t.rewind) && turns.slice(0, i).findLast(u => u.role === 'compact' || (u.usage && contextSize(u.usage)))?.usage
    if (last) return before(i, contextSize(last))
    const size = t.usage && contextSize(t.usage)
    if (size) return before(i, size)
  }
  return null
}

// What the Summary shows at the conversation row `at` (null: the end): what the session had spent by then (`sofar`), the context
// holding the row (`point`, see contextAt), and whether its size is `rough`, a guess until the reply after a compaction
export function figuresAt(meta, turns, instructions, at) {
  return { sofar: totalsBy(meta, at == null ? null : rowUntil(turns, at)), ...contextHolding(meta, turns, instructions, at) }
}

// The context holding the conversation row `at` (null: the end) as figuresAt has it: { point, rough }
export function contextHolding(meta, turns, instructions, at) {
  const read = at != null && contextAt(turns, at)
  return { point: read || { turns, size: contextTokens(meta, instructions) }, rough: meta.contextCompacted && !read }
}

// What fills a context of `size` tokens made of `turns`, as categories of { name, tokens } parts: what the System rows it holds list
// (see contextHeld), then Messages as what's left
export function contextParts(turns, size) {
  const held  = [...contextHeld(turns).values()]
  const units = held.filter(h => h.id != null).map(h => contextUnit(h.b))
  if (!units.length) return []
  const groups = new Map()
  const add = ([key, name], tokens) => {
    if (!groups.has(key)) groups.set(key, new Map())
    const children = groups.get(key)
    children.set(name, (children.get(name) ?? 0) + tokens)
  }
  // A deferred tool's definition is in the context only through the ToolSearch result naming it, a message like the rest
  const found = new Set(held.flatMap(h => h.b.result?.content ?? h.b.content ?? []).filter(c => c?.type === 'tool_reference').map(c => c.tool_name))
  // A tool defined anew replaces its earlier definition
  const defined = new Map(units.flatMap(u => u.key === 'systemTools' ? u.items.map(it => [it.name, it]) : []))
  const servers = new Map(units.flatMap(u => u.key === 'mcp' ? u.items.map(it => [toolPrefix(it.server), it.name]) : []))
  for (const unit of units) {
    if (!unit.items.length) add([unit.key, unit.name], blockTokens(unit.b))
    const counted = unit.items.filter(it => (unit.key !== 'systemTools' || defined.get(it.name) === it) && (!it.deferred || found.has(it.name)))
    for (const it of counted) {
      add(itemPlace(unit, it.name, servers), countTokens(`${it.name}: ${it.content}`))
    }
  }
  const listed = groups.get('messages')
  groups.delete('messages')
  const parts = [...groups].map(([key, children]) => {
    const list = [...children].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens)
    return { key, name: CATEGORIES[key], tokens: list.reduce((a, c) => a + c.tokens, 0), children: list }
  })
  const messages = size - parts.reduce((a, p) => a + p.tokens, 0)
  // a System row's block is counted in its own category already
  if (messages > 0) parts.push({ key: 'messages', name: CATEGORIES.messages, tokens: messages, children: messageParts(held.filter(h => h.id == null), messages, listed) })
  return parts.filter(p => p.tokens > 0).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key))
}

// The tokens the compactions of `turns` took out of a context now of `size` tokens: its size before each, as Claude Code logs it,
// less the next request's, `size` being the one after the last
export function compactedTokens(turns, size) {
  return turns.reduce((sum, t, i) => {
    const before = t.role === 'compact' && t.blocks[0].preTokens
    if (!before) return sum
    const next = turns.slice(i + 1).find(u => u.usage && contextSize(u.usage))
    return sum + Math.max(0, before - (next ? contextSize(next.usage) : size))
  }, 0)
}
