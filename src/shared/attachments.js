// Context the user brought in themselves (IDE state, @-mentions) — every other attachment is Claude Code's own
export const USER_ATTACHMENTS = new Set(['opened_file_in_ide', 'selected_lines_in_ide', 'selected_lines_in_diff', 'file', 'already_read_file'])

// The texts the model read for an attachment: each `rendered` part's content, a string, or text blocks (the memory files' since 2.1.348)
export const renderedTexts = rendered => (rendered ?? []).flatMap(r => typeof r?.content === 'string' ? [r.content]
  : Array.isArray(r?.content) ? r.content.filter(b => typeof b?.text === 'string').map(b => b.text) : [])
