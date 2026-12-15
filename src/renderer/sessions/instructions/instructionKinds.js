import { blockTokens, contentText } from '../view/transcript.js'
import { blockView, clip, parseCommand } from '../view/labels.js'
import { identity } from '../context/contextHeld.js'
import { blockSize } from '../context/blockParts.js'
import { instructionKind } from './instructions.js'

// What leads a request, the user's own memory files first, then what the conversation adds
const KINDS = {
  memory: 'Memory files', prompt: 'System prompt', tools: 'System tools', mcp: 'MCP servers', skills: 'Skills', agents: 'Agent types',
  compact: 'Compact summary', loaded: 'Skills loaded', hooks: 'Hooks', messages: 'System messages', prompts: 'Your prompts',
  attached: 'Your attachments',
}

function label(b, view) {
  if (b.type === 'instruction') return b.it.name && b.it.memory_type ? `${b.it.name} (${b.it.memory_type})` : b.it.name ?? b.it.file_path // the user's and the project's CLAUDE.md apart
  if (view) return view.title
  if (b.type === 'skill') return b.name ?? 'Skill'
  if (b.type === 'tool_use') return b.input?.skill ?? 'Skill'
  if (b.type === 'compact') return 'Compact summary'
  if (b.type === 'image') return 'Image'
  const cmd = parseCommand(b.text)
  return clip(cmd?.name ? `${cmd.name} ${cmd.args}` : cmd?.caveat || b.text, 80)
}

// What it says, '' where the transcript holds no text of it
function textOf(b, view) {
  if (b.type === 'instruction') return b.it.content ?? ''
  if (view) return view.body ?? ''
  if (b.type === 'compact') return b.summary ?? ''
  if (b.type === 'tool_use') return contentText(b.result?.content) // the skill's body, in its result
  return b.text ?? ''
}

// The instruction `b` of the turn `t`; an attachment's `view` parsed once, for the view to reuse, `id` what a re-send of it replaces
// (see contextHeld), `tokens` as the context's other blocks are sized (see blockParts), a strip whole. One in a Proxy turn (a title,
// an auto-mode check) is `side`: a request apart from the conversation's, outside its context
export function entryOf(b, t) {
  const view = b.type === 'attachment' ? blockView(b) : null
  return {
    kind: instructionKind(b, t.role), label: label(b, view), text: textOf(b, view), ts: t.ts, block: b, view,
    tokens: b.type === 'instruction' ? blockTokens(b) : blockSize(t, b), id: identity(t, b), side: t.role === 'instruction',
  }
}

// `entries` by kind, as [{ key, name, entries }]
export function byKind(entries) {
  const groups = Object.groupBy(entries, e => e.kind)
  return Object.entries(KINDS).filter(([key]) => groups[key]).map(([key, name]) => ({ key, name, entries: groups[key] }))
}
