import { groupOf, isConversation } from '../view/transcript.js'
import { blockView, isClearTurn, isCounted } from '../view/labels.js'

// What a context still holds of the turns that led to it, for whatever sizes or lists it (the Summary's contextParts, the Instructions tab):
// - a compaction or /clear starts it over: the messages before it are gone, with the attachments they carried
// - a rewind takes out the conversation since the prompt it went back to
// - neither takes what its own turn leads with: the caveat a /clear is logged with, the listings a rewinding prompt's request sends
// - what the requests send, the System rows' strips, outlives both: a strip is listed only when first sent, so one sent again
//   word for word shows nowhere and the copy from before stands for it
// - a side request (a title, an auto-mode check) is in no context

// The kind of message a System row's block reaches the model in, where the request has no part of its own for it: the deferred
// tools' names, the agent listing and the reminders Claude Code injects. null for the rest
export function messageKind(b) {
  const type = b.attachment?.type ?? b.it.file_path
  if (type === 'Deferred Tools' || type === 'deferred_tools_delta') return 'Deferred tool names'
  const group = groupOf(b)
  return group === 'agents' ? 'Agent types' : group === 'context' ? 'Session context' : null
}

// What a re-send of a System row's block replaces: the system prompt or a memory file at its path, a listing a retried prompt sends
// again word for word (the rest adds up, as tools and reminders do). null for any other block, which adds up however alike
export function identity(t, b) {
  if (t.role !== 'system') return null
  if (b.type === 'attachment') return b.folded && isCounted(b) ? blockView(b).body : null
  if (b.type !== 'instruction') return null
  const group = groupOf(b)
  return group === 'prompt' || group === 'memory' ? b.it.file_path : b.it.hash ?? b.it.content
}

// The turns the turn at `i` leads with, ahead of it: what its request sent, which flatten backdates to it, and what the user attached
function leading(turns, i) {
  const own = new Set()
  for (let j = i - 1; j >= 0 && !isConversation(turns[j]); j--) {
    if (turns[j].role === 'user' || turns[j].ts >= turns[i].ts) own.add(turns[j])
  }
  return own
}

// The blocks a context made of `turns` still holds, in the order sent, as a Map of { t, b, id }: `id` for a System row's strip or
// counted attachment (see identity), which it's keyed by, null for a block of the conversation, keyed by itself
export function contextHeld(turns) {
  const held = new Map()
  const keep = test => {
    for (const [key, h] of held) {
      if (!test(h)) held.delete(key)
    }
  }
  for (const [i, t] of turns.entries()) {
    if (t.role === 'instruction') continue
    const cut = t.role === 'compact' || isClearTurn(t)
    if (cut || t.rewind) {
      const own     = leading(turns, i)
      const earlier = h => !cut && t.rewind.since != null && h.t.ts < t.rewind.since
      keep(h => h.b.type === 'instruction' || own.has(h.t) || earlier(h))
    }
    if (cut) {
      for (const h of held.values()) {
        h.before = true
      }
    }
    for (const b of t.blocks) {
      const id   = identity(t, b)
      const kind = id == null ? null : messageKind(b)
      // A kind that rides in a message went with the messages: its copy from before stands only until the kind is sent anew
      if (kind) keep(h => !(h.before && h.kind === kind))
      held.delete(id ?? b)
      held.set(id ?? b, { t, b, id, kind })
    }
  }
  return held
}

// Whether `held` (see contextHeld) has the block `b`: itself, or by its `id` the copy that stands for it
export function holds(held, id, b) {
  const h = held.get(id ?? b)
  return !!h && h.b.it?.content === b.it?.content // a system prompt or memory file since changed is another
}
