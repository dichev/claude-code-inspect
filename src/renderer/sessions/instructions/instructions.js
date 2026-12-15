import { groupOf } from '../view/transcript.js'
import { interruptLabel, isCounted, parseCommand } from '../view/labels.js'
import { USER_ATTACHMENTS } from '../../../shared/attachments.js'

// What steers the agent — system prompt, tool definitions, memory files, listings, reminders, the session's context (its environment,
// model and date, which the agent acts on too), hooks, prompts, skills, the compact summary — as against the information it works on:
// tool traffic, files it reads, task events and reports, the CLI's notices.
// What the user attaches to a prompt (an IDE selection, an @-file, an image) is part of the prompt: it's what the prompt is about.
// An unknown attachment or reminder counts as an instruction: Claude Code keeps adding them, and hiding one would hide a steer.

// Attachments, reminders and messages that only state facts
const FACT_ATTACHMENTS = new Set([
  'credential_org', 'budget_usd', 'edited_text_file', 'diagnostics',
  'total_tokens_reminder', 'thinking_drop', 'task_status', 'compact_file_reference', 'deferred_tools_record', 'prompt_snapshot', 'hook_success',
])
const FACT_REMINDERS = new Set(['Token Budget', 'Agents', 'Notification'])
// Also the tool calls a compaction replays as reminders, so the files read before it stay read
const FACT_TEXT = /^\s*(<system-reminder>\s*)?(<tools-used-before-summary>|<task-notification>|Called the \w+ tool with the following input|Result of calling the \w+ tool)|<agent-message[^>]*>\s*\[Subagent hand-back\]/

// A background task's event or a subagent's report, which come in as queued messages like a peer's request does
const isReport = att => att.type === 'queued_command' && (att.commandMode === 'task-notification' || !!att.origin?.handback)

// The kind of instruction the block `b` is, in a turn of `role` (a key of instructionKinds' KINDS); null for what isn't one.
// Claude's own words are what the instructions produce, not one of them
export function instructionKind(b, role) {
  if (b.type === 'compact') return 'compact'
  if (b.type === 'skill') return 'loaded'
  if (b.type === 'tool_use') return b.name === 'Skill' ? 'loaded' : null // its result carries the skill's body
  if (b.type === 'image') return role === 'user' ? 'attached' : null
  if (b.type === 'text') {
    if (role === 'assistant' || FACT_TEXT.test(b.text) || interruptLabel(b.text)) return null // an interruption is the CLI's mark, not a prompt
    const cmd = parseCommand(b.text)
    if (cmd && !cmd.name && !cmd.caveat) return null // a command's bare output is what it printed
    return role === 'user' ? 'prompts' : 'messages'
  }
  if (b.type === 'instruction') {
    if (b.it.file_path === 'MCP Tools') return 'mcp' // a server's tools beside its instructions
    const fact = groupOf(b) === 'context' && (FACT_REMINDERS.has(b.it.file_path) || FACT_TEXT.test(b.it.content))
    return fact ? null : groupKind(b)
  }
  if (b.type === 'attachment') {
    const { type } = b.attachment
    if (isReport(b.attachment)) return null
    if (USER_ATTACHMENTS.has(type)) return b.unsent ? null : 'attached'
    if (b.folded && (!isCounted(b) || FACT_ATTACHMENTS.has(type))) return null
    if (type.startsWith('hook_')) return 'hooks'
    return b.folded ? groupKind(b) : 'messages' // a directive: a mode switch, a peer's message, …
  }
  return null
}

// A System row block's kind: a reminder is told as the CLI's other messages are
const groupKind = b => { const group = groupOf(b); return group === 'context' ? 'messages' : group }

// The blocks of `t` that are instructions
export const instructionsOf = t => t.blocks.filter(b => instructionKind(b, t.role))
