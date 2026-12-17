import { contentText } from '../view/transcript.js'
import { blockView, clip, droppedNote, stripAnsi, toolSummary } from '../view/labels.js'
import { contextHeld, holds, identity } from '../context/contextHeld.js'
import { blockParts } from '../context/blockParts.js'
import { labelText } from '../view/connectors.js'
import { fenced } from '../../utils/textBlock.js'
import { instructionKind } from './instructions.js'

// What the conversation adds to the context besides instructions, by kind, in the order the tabs show them. A Skill call is left out:
// its result is the skill loaded, an instruction. Notices: what the CLI tells Claude that isn't one, a command's output, a background
// task's report, a file changed on disk. Encrypted thinking holds no text to show or count
const KINDS = { replies: 'Claude messages', thinking: 'Thinking', notices: 'Notices', calls: 'Tool calls' }

// The tab a part of the conversation counts in, by its kind as blockParts names it: a tool call's result with the call, the rest notices
const TAB_OF = { 'Claude messages': 'replies', Thinking: 'thinking', 'Tool calls': 'calls', 'Tool results': 'calls' }
const tabOf  = part => TAB_OF[part.kind] ?? 'notices'

// What the block `b` of the turn `t` adds that isn't an instruction, as blockParts sizes it
const partsOf = (t, b) => instructionKind(b, t.role) ? [] : blockParts(t, b)

// How a conversation block reads as a document, { label, text, view }: a tool call with its result, a notice without its tags
function shown(t, b) {
  if (b.type === 'structured_output') return { label: 'Structured output', text: JSON.stringify(b.data, null, 2) }
  if (b.type === 'tool_use') return toolDoc(toolSummary(labelText(b), b.input), JSON.stringify(b.input, null, 2), b.result?.content)
  if (b.type === 'tool_result') return toolDoc('Tool result', '', b.content)
  if (b.type === 'image') return { label: 'Image', text: '' }
  if (b.type === 'attachment') {
    const view = blockView(b)
    return { label: view.title, text: view.body, view }
  }
  const text = b.thinking ?? (t.role === 'assistant' ? b.text : stripAnsi(b.text).replace(/<\/?local-command-std(?:out|err)>/g, '').trim())
  return { label: clip(text, 80), text }
}

// A tool call as it reads: its input and its result's text, as markdown that tells them apart
function toolDoc(label, input, content) {
  const output = contentText(content)
  const told   = [input && `**Input**\n\n${fenced(input, 'json')}`, output && `**Output**\n\n${fenced(output)}`]
  return { label, text: [input, output].filter(Boolean).join('\n'), view: { markdown: told.filter(Boolean).join('\n\n') } }
}

// The conversation as tabs, [{ key, name, docs }], each doc a part of a conversation row (`groups`' index, its first turn's uuid as `at`),
// as the instruction tabs' entries are: { key, at, index, ts, label, text, tokens, block, view, images, dim, note }, dim with a note
// telling why where the context at the end (`end`, see contextHeld) no longer has it
export function conversationTabs(turns, groups, end = contextHeld(turns)) {
  const rowOf = new Map(groups.flatMap((g, index) => g.turns.map(t => [t, index])))
  const cutAt = groups.findLastIndex(g => g.kind === 'compact')
  const tabs  = Object.fromEntries(Object.keys(KINDS).map(key => [key, []]))
  for (const t of turns) {
    const index = rowOf.get(t)
    for (const b of index == null ? [] : t.blocks) {
      const parts  = partsOf(t, b)
      const images = parts.flatMap(p => p.images)
      const doc    = parts.length ? shown(t, b) : null
      if (!doc?.text && !images.length) continue
      const kind = tabOf(parts[0])
      const docs = tabs[kind]
      const held = holds(end, identity(t, b), b)
      docs.push({
        ...doc, kind, images, tokens: parts.reduce((n, p) => n + p.tokens, 0), key: `${kind}${docs.length}`, at: groups[index].turns[0].uuid, index, ts: t.ts,
        block: kind === 'replies' && b.type === 'text' ? b : { type: 'part' },
        dim: !held, note: held ? null : droppedNote(index < cutAt),
      })
    }
  }
  return Object.entries(KINDS).filter(([key]) => tabs[key].length).map(([key, name]) => ({ key, name, docs: tabs[key] }))
}

// The blocks of Claude's thinking that `held` has (see contextHeld) and the transcript holds encrypted, no text to count
export const encryptedThinking = held => [...held.values()].reduce((n, { b }) => n + (b.type === 'thinking' && b.redacted || 0), 0)

// The tokens of the conversation that `held` has (see contextHeld), by kind (see KINDS)
export function conversationTokens(held) {
  const sums = Object.fromEntries(Object.keys(KINDS).map(key => [key, 0]))
  for (const { t, b } of held.values()) {
    for (const part of partsOf(t, b)) {
      sums[tabOf(part)] += part.tokens
    }
  }
  return sums
}
