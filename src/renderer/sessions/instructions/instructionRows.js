import { groupTurns } from '../view/transcript.js'
import { compactTitle, droppedNote, rewindTitle, SIDE_NOTE } from '../view/labels.js'
import { contextHeld, holds } from '../context/contextHeld.js'
import { instructionsOf } from './instructions.js'
import { byKind, entryOf } from './instructionKinds.js'

const YOURS = new Set(['prompts', 'attached'])

// The conversation's rows that hold instructions or change what the context holds, as [{ at, index, ts, divider, compact, rewind, kinds }]:
// `at` the row's first turn, as the Summary jumps to it, `index` its place among `groups`, `divider` the break in the context it
// opens with, `kinds` its instructions by kind, each knowing its row by `at` and `index`, and whether the context at the end has it
// (`held`, of `end`, see contextHeld). One sent again word for word (the listings Claude Code sends again after each rewind) is
// listed once, where it first came
export function instructionRows(turns, groups = groupTurns(turns), end = contextHeld(turns)) {
  const seen  = new Set()
  const again = e => {
    const key = `${e.id}\n${e.text}`
    return e.id != null && (seen.has(key) || !seen.add(key))
  }
  return groups.map((g, index) => {
    const at      = g.turns[0].uuid
    const entries = g.turns.flatMap(t => instructionsOf(t).map(b => entryOf(b, t))).filter(e => !again(e))
      .map(e => ({ ...e, at, index, held: holds(end, e.id, e.block) }))
    const rewind  = g.turns.find(t => t.rewind)?.rewind ?? null
    const compact = g.kind === 'compact'
    const divider = compact ? compactTitle(g.turns[0].blocks[0]) : rewind ? rewindTitle(rewind).join('') : null
    return { at, index, ts: g.turns[0].ts, divider, compact, rewind, kinds: byKind(entries) }
  }).filter(row => row.kinds.length > 0 || row.rewind)
}

// How many of `rows` come ahead of the first prompt a request answered: the first request's instructions lead it, so a command run in
// the CLI before it (/model) isn't that prompt
function startCount(rows) {
  const sent  = rows.findIndex(r => r.kinds.some(k => k.entries.some(e => e.block.type === 'instruction' && !e.side)))
  const first = rows.findIndex((r, i) => i >= sent && r.kinds.some(k => k.key === 'prompts'))
  return first < 0 ? rows.length : first
}

// The session's instructions split where the first prompt comes (see startCount), as { start, later }: `start` what it began with by kind,
// [{ key, name, entries, tokens }], `tokens` leaving out side requests, outside any context; `later` what came after as two tabs,
// [{ key, name, rows }], the user's prompts with what they attached and the other instructions. An entry the context doesn't hold at
// the end is `dim`, with a `note` telling why; a row opening with a break in the context (a compaction, a rewind) carries its
// `divider`, in each tab
export function instructionSides(rows) {
  const cutAt   = rows.findLast(r => r.compact)?.index ?? -1
  const noteOf  = (e, later) => {
    if (e.side) return SIDE_NOTE
    return e.held ? null : droppedNote(later && e.index < cutAt && e.block.type !== 'instruction') // what each request sends outlives a compaction
  }
  const shown   = later => k => ({ ...k, entries: k.entries.map(e => ({ ...e, dim: !e.held, note: noteOf(e, later) })) })
  const noted   = (list, later) => withContent(list.map(r => ({ ...r, kinds: r.kinds.map(shown(later)) })))
  const split   = startCount(rows)
  const ahead   = rows.slice(0, split)
  const start   = byKind(kindEntries(noted(kindsOf(ahead, false), false)))
    .map(k => ({ ...k, tokens: k.entries.filter(e => !e.side).reduce((n, e) => n + e.tokens, 0) }))
  const later   = noted([...kindsOf(ahead, true), ...rows.slice(split)], true) // the user's are later's
  const tab     = (key, name, yours) => ({ key, name, rows: withContent(kindsOf(later, yours), r => r.compact) }) // a compaction shows in the tab without its row too
  return { start, later: [tab('prompts', 'Your prompts', true), tab('others', 'Other instructions', false)].filter(t => t.rows.length) }
}

const kindEntries = rows => rows.flatMap(r => r.kinds.flatMap(k => k.entries))

// `rows` cut down to the user's kinds (`yours`) or to the others
const kindsOf = (rows, yours) => rows.map(r => ({ ...r, kinds: r.kinds.filter(k => YOURS.has(k.key) === yours) }))

// The tokens of `rows`' instructions that `held` has (the contextHeld of the context at a conversation row), by side and later tab
// as instructionSides splits them: { initial, prompts, others }
export function heldTokens(rows, held) {
  const split = rows[startCount(rows)]?.index ?? Infinity
  const sums  = { initial: 0, prompts: 0, others: 0 }
  for (const e of kindEntries(rows)) {
    if (holds(held, e.id, e.block)) sums[YOURS.has(e.kind) ? 'prompts' : e.index < split ? 'initial' : 'others'] += e.tokens
  }
  return sums
}

// The rows with instructions to show, a break in the context on a row without any carried to the next one that has, the latest
// where several meet (rewinds back to back, a rewind to a prompt that's an interruption's mark); only the breaks `carries` picks
function withContent(rows, carries = () => true) {
  let pending = null
  return rows.flatMap(r => {
    if (r.divider != null && carries(r)) pending = r.divider
    if (!r.kinds.length) return []
    const row = { ...r, divider: r.divider ?? pending }
    pending = null
    return [row]
  })
}

// A listing's items (skills, agents, MCP servers) between the text around them, as { intro, items, outro }; null for any other
export function listingOf({ block, view }) {
  const listing = block.it ?? view
  return listing?.items?.length ? listing : null
}

// Memory files' types in the tree's order, the narrowest first, each as its section is named; any other after them
const MEMORY_TYPES = { Local: 'Local', Project: 'Project', User: 'User', Auto: 'Auto memory' }
const TYPE_ORDER   = Object.keys(MEMORY_TYPES)
const typeRank     = type => TYPE_ORDER.includes(type) ? TYPE_ORDER.indexOf(type) : TYPE_ORDER.length

// A type's standard files (CLAUDE.md, AGENTS.md, named bare, see claudeMarkers) ahead of the rest, as .claude/rules/*.md
const standardFirst = docs => docs.toSorted((a, b) => isPathName(a) - isPathName(b))
const isPathName    = d => /[\\/]/.test(d.name ?? d.label)

// A tab's documents as the sections of its tree, [{ key, name, docs }]: an initial tab's under its name, its memory files by type, as
// /context tells them apart, each `name`d without it, standard files first; its listings under none, each heading its own `items`; the user's prompts in order;
// the other instructions by kind; a conversation tab's (see conversationTabs) as they are
export function sectionsOf({ key, name, entries, rows, docs }) {
  if (docs) return [{ key, name, docs }]
  if (key === 'prompts') return [{ key, name, docs: rows.map(promptDoc) }]
  const keyed = (key, list) => list.map((e, i) => ({ ...e, key: `${key}${i}` }))
  if (rows) return byKind(kindEntries(rows)).map(k => ({ key: k.key, name: k.name, docs: keyed(k.key, k.entries) }))
  const own = keyed(key, entries).map(d => ({ ...d, items: listingOf(d)?.items }))
  if (own.some(d => d.items)) return [{ key, docs: own }]
  if (key !== 'memory') return [{ key, name, docs: own }]
  const types = Object.groupBy(own.map(d => ({ ...d, name: d.block.it?.name })), d => d.block.it?.memory_type || name)
  return Object.entries(types).sort(([a], [b]) => typeRank(a) - typeRank(b))
    .map(([type, docs]) => ({ key: type, name: MEMORY_TYPES[type] ?? type, docs: standardFirst(docs) }))
}

// A prompt's row as a document titled by the prompt, what it attached among its `parts`
function promptDoc(row) {
  const parts = kindEntries([row])
  return { ...parts[0], key: row.at, divider: row.divider, parts, tokens: parts.reduce((n, e) => n + e.tokens, 0) } // the prompt leads (see byKind)
}
