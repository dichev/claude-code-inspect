import { describe, it, expect } from 'vitest'
import { flatten } from '../src/renderer/sessions/view/transcript.js'
import { instructionsOf } from '../src/renderer/sessions/instructions/instructions.js'
import { countTokens } from '../src/shared/tokenizer/claudeTokenizer.js'
import { heldTokens, instructionRows, instructionSides, sectionsOf } from '../src/renderer/sessions/instructions/instructionRows.js'
import { contextHeld } from '../src/renderer/sessions/context/contextHeld.js'

const ts = '2026-12-08T10:00:00.000Z'
const strip = file_path => ({ timestamp: ts, file_path, content: `${file_path} text`, hash: file_path })
const att = (type, rest = {}) => ({ type: 'attachment', uuid: type, timestamp: ts, attachment: { type, ...rest }, rendered: [{ content: `${type} text` }] })
const kept = turns => turns.flatMap(instructionsOf)

describe('instructionsOf', () => {
  it('keeps the system prompt, the tool definitions, memory files and the environment', () => {
    const turns = flatten([], { loop: [strip('System Prompt'), strip('System Tools'), strip('MCP Tools'), { ...strip('CLAUDE.md'), name: 'CLAUDE.md' }, strip('Environment'), strip('Attribution')] })
    expect(kept(turns).map(b => b.it.file_path)).toEqual(['System Prompt', 'System Tools', 'MCP Tools', 'CLAUDE.md', 'Environment', 'Attribution'])
  })

  it('drops the reads a compaction replays as reminders', () => {
    const replay = (file_path, content) => ({ ...strip(file_path), content })
    const turns = flatten([], { loop: [replay('Called the Read tool with the fol…', 'Called the Read tool with the following input: {}'), replay('Result of calling the Read tool:', 'Result of calling the Read tool:\n1\tx'), replay('<tools-used-before-summary>Glob</…', '<tools-used-before-summary>Glob</tools-used-before-summary>')] })
    expect(kept(turns)).toEqual([])
  })

  it('keeps the user\'s prompt with what they attached to it, as one', () => {
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'x' } }
    const turns = flatten([
      att('selected_lines_in_ide', { filename: 'a.js', lineStart: 1, lineEnd: 2, content: 'code' }),
      { type: 'user', uuid: 'u', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: 'fix it' }, image] } },
    ])
    expect(kept(turns).map(b => b.attachment?.type ?? b.type)).toEqual(['selected_lines_in_ide', 'text', 'image'])
    expect(instructionRows(turns).flatMap(r => r.kinds.map(k => [k.key, k.entries.map(e => e.label)]))).toEqual([['attached', ['Selection in IDE: a.js:L1-2', 'Image']], ['prompts', ['fix it']]])
  })

  it('keeps a skill call and the reminders that steer, not Claude\'s words, tool calls or facts', () => {
    const turns = flatten([
      { type: 'user', uuid: 'u', timestamp: ts, message: { role: 'user', content: 'go' } },
      { type: 'assistant', uuid: 'a1', timestamp: ts, message: { id: 'm1', role: 'assistant', content: [
        { type: 'text', text: 'on it' },
        { type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'simplify' } },
        { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'a.js' } },
      ] } },
      { type: 'user', uuid: 'r', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }, { type: 'tool_result', tool_use_id: 't2', content: 'code' }] } },
      att('task_reminder'), att('date'), att('diagnostics'), att('nested_memory', { path: 'sub/CLAUDE.md' }),
      att('hook_additional_context', { hookName: 'Stop', content: 'run the tests' }),
    ])
    const blocks = kept(turns)
    expect(blocks.filter(b => b.type === 'tool_use').map(b => b.name)).toEqual(['Skill'])
    expect(blocks.filter(b => b.type === 'attachment').map(b => b.attachment.type)).toEqual(['task_reminder', 'date', 'nested_memory', 'hook_additional_context'])
    expect(blocks.some(b => b.text === 'on it')).toBe(false)
  })

  it('keeps a peer\'s message but not a task\'s event or a subagent\'s report', () => {
    const queued = (uuid, rest) => ({ ...att('queued_command', { prompt: uuid, ...rest }), uuid })
    const turns = flatten([
      queued('peer', { commandMode: 'prompt', origin: { kind: 'peer', from: 'lead' } }),
      queued('event', { commandMode: 'task-notification' }),
      queued('report', { commandMode: 'prompt', origin: { kind: 'peer', handback: true } }),
    ])
    expect(kept(turns).map(b => b.attachment.prompt)).toEqual(['peer'])
    const logged = flatten([{ type: 'user', uuid: 'n', timestamp: ts, message: { role: 'user', content: '<task-notification>\n<status>completed</status>\n</task-notification>' } }])
    expect(kept(logged)).toEqual([])
  })

  it('drops a command\'s bare output but keeps the command', () => {
    const meta = (uuid, content) => ({ type: 'user', uuid, timestamp: ts, isMeta: true, message: { role: 'user', content } })
    const turns = flatten([
      { type: 'user', uuid: 'c', timestamp: ts, message: { role: 'user', content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } },
      meta('o', '<local-command-stdout>Set model to opus</local-command-stdout>'),
    ])
    expect(kept(turns).map(b => b.text)).toEqual([expect.stringContaining('/model')])
  })

  it('drops the mark an interruption leaves', () => {
    const turns = flatten([{ type: 'user', uuid: 'i', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }])
    expect(kept(turns)).toEqual([])
  })
})

describe('instructionRows', () => {
  const at = time => `2026-12-08T10:0${time}:00.000Z`
  const user = (uuid, time, rest = {}) => ({ type: 'user', uuid, timestamp: at(time), message: { role: 'user', content: `${uuid} prompt` }, ...rest })
  const reply = (uuid, time) => ({ type: 'assistant', uuid, timestamp: at(time), message: { id: uuid, role: 'assistant', content: [{ type: 'text', text: 'done' }] } })
  const skills = (uuid, time) => ({ ...att('skill_listing', { skillCount: 1, content: '- dataviz: charts' }), uuid, timestamp: at(time) })
  const entries = rows => rows.map(r => r.kinds.map(k => [k.key, k.entries.map(e => e.label)]))

  it('lists the session\'s rows in order without Claude\'s, each jumping to its first turn', () => {
    const rows = instructionRows(flatten([user('p1', 1), reply('a1', 2), user('p2', 3), reply('a2', 4)], { loop: [{ ...strip('System Prompt'), timestamp: at(1) }] }))
    expect(entries(rows)).toEqual([[['prompt', ['System Prompt']]], [['prompts', ['p1 prompt']]], [['prompts', ['p2 prompt']]]])
    expect(rows.slice(1).map(r => r.at)).toEqual(['p1', 'p2'])
    expect(rows.map(r => r.index)).toEqual([0, 1, 3]) // Claude's reply, row 2, holds none
  })

  it('keeps what a compaction summarized, opening its summary with a divider', () => {
    const rows = instructionRows(flatten([
      user('p1', 1), reply('a1', 2),
      { ...user('s', 3), parentUuid: 'b', isCompactSummary: true },
      { type: 'system', subtype: 'compact_boundary', uuid: 'b', timestamp: at(3), compactMetadata: { trigger: 'manual', preTokens: 1000 } },
      user('p2', 4),
    ]))
    expect(entries(rows).map(([[key]]) => key)).toEqual(['prompts', 'compact', 'prompts'])
    expect(rows.map(r => r.divider)).toEqual([null, expect.stringContaining('Conversation compacted (manual'), null])
  })

  const human = (uuid, time, n, rest = {}) => user(uuid, time, { origin: { kind: 'human' }, turnPosition: { promptIndex: n }, ...rest })
  const notes = list => list.rows.flatMap(r => r.kinds.flatMap(k => k.entries.map(e => [e.label, e.note])))
  const compacted = [
    user('p1', 1), reply('a1', 2),
    { ...user('s', 3), parentUuid: 'b', isCompactSummary: true },
    { type: 'system', subtype: 'compact_boundary', uuid: 'b', timestamp: at(3), compactMetadata: { trigger: 'manual', preTokens: 1000 } },
    user('p2', 4),
  ]

  const tab = (later, key) => later.find(t => t.key === key)

  it('splits at the first prompt: the initial context by kind in the order Claude reads it, a side request not counted, then the user\'s prompts and the rest', () => {
    const loop = [strip('System Prompt'), { ...strip('CLAUDE.md'), name: 'CLAUDE.md', kind: 'agent' }].map(s => ({ ...s, timestamp: at(1) })) // a subagent's loop is in context too
    const side = [{ ...strip('System Prompt'), timestamp: at(1), kind: 'title', memory_type: 'Session title' }]
    const { start, later } = instructionSides(instructionRows(flatten([skills('s1', 1), user('p1', 1), reply('a1', 2), att('task_reminder')], { loop, side })))
    expect(start.map(k => k.key)).toEqual(['prompt', 'memory', 'skills']) // what the request sent leads what was logged with the prompt
    expect(start[0].tokens).toBe(countTokens('System Prompt text'))
    expect(start[0].entries.filter(e => e.side).map(e => e.note)).toEqual([expect.stringContaining('not in context')])
    expect(later.map(t => [t.key, t.rows.map(r => r.kinds.map(k => k.key))])).toEqual([['prompts', [['prompts']]], ['later-messages', [['messages']]]])
  })

  it('groups the later instructions after the user\'s prompts, each kind where it first came, as on the initial side', () => {
    const later = (type, time, rest) => ({ ...att(type, rest), uuid: type, timestamp: at(time) })
    const { later: tabs } = instructionSides(instructionRows(flatten([
      user('p1', 1), reply('a1', 2), later('task_reminder', 3), skills('s2', 4), later('agent_listing_delta', 5, { addedTypes: ['x'] }), user('p2', 6),
    ])))
    expect(tabs.map(t => [t.key, t.name, t.tint, t.rows.flatMap(r => r.kinds.map(k => k.key))])).toEqual([
      ['prompts', 'Your prompts', 'prompts', ['prompts', 'prompts']],
      ['later-messages', 'System messages', 'messages', ['messages']],
      ['later-skills', 'Skills', 'skills', ['skills']],
      ['later-agents', 'Agent types', 'agents', ['agents']],
    ])
  })

  it('splits at the prompt the first request answered, a command run in the CLI before it among the prompts', () => {
    const command = { ...user('m', 1), message: { role: 'user', content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } }
    const { start, later } = instructionSides(instructionRows(flatten([command, user('p1', 2), reply('a1', 3)], { loop: [{ ...strip('System Prompt'), timestamp: at(2) }] })))
    expect(start.map(k => k.key)).toEqual(['prompt'])
    expect(tab(later, 'prompts').rows.map(r => r.at)).toEqual(['m', 'p1'])
  })

  it('lists a listing sent again word for word once, where it first came', () => {
    const { start, later } = instructionSides(instructionRows(flatten([skills('s1', 1), user('p1', 1), reply('a1', 2), skills('s2', 3), user('p2', 3)])))
    expect(start.find(k => k.key === 'skills').entries.map(e => e.at)).toEqual(['s1'])
    expect(later.map(t => t.key)).toEqual(['prompts'])
  })

  it('dims the prompts a compaction summarized, telling why, its divider on the first row after it in each tab', () => {
    const { later } = instructionSides(instructionRows(flatten(compacted)))
    const read = ({ kinds: [{ entries: [e] }], divider }) => [e.dim, e.note, !!divider]
    expect(tab(later, 'prompts').rows.map(read)).toEqual([[true, 'dropped by a compaction', false], [false, null, true]])
    expect(tab(later, 'later-compact').rows.map(r => [r.kinds[0].key, !!r.divider])).toEqual([['compact', true]])
  })

  it('counts by side what a context holds: before a compaction what it dropped, after it what came since', () => {
    const turns = flatten(compacted, { loop: [{ ...strip('System Prompt'), timestamp: at(1) }] })
    const rows  = instructionRows(turns)
    const upTo  = uuid => contextHeld(turns.slice(0, turns.findIndex(t => t.uuid === uuid) + 1))
    expect(heldTokens(rows, upTo('p1'))).toEqual({ initial: countTokens('System Prompt text'), prompts: countTokens('p1 prompt') })
    expect(heldTokens(rows, upTo('p2'))).toMatchObject({ initial: countTokens('System Prompt text'), prompts: countTokens('p2 prompt') }) // p1 the compaction dropped
    expect(heldTokens(rows, upTo('p2'))['later-compact']).toBeGreaterThan(0) // its summary
  })

  it('counts a directive sent again word for word each time, and a listing once', () => {
    const hook  = uuid => ({ ...att('hook_additional_context', { hookName: 'Stop', content: 'run the tests' }), uuid })
    const turns = flatten([skills('s1', 1), user('p1', 1), reply('a1', 2), hook('h1'), skills('s2', 3), user('p2', 3), reply('a2', 4), hook('h2')])
    const rows  = instructionRows(turns)
    const hooks = rows.flatMap(r => r.kinds.filter(k => k.key === 'hooks').flatMap(k => k.entries))
    expect(hooks.map(e => e.held)).toEqual([true, true])
    expect(heldTokens(rows, contextHeld(turns))['later-hooks']).toBe(2 * hooks[0].tokens)
    expect(heldTokens(rows, contextHeld(turns)).initial).toBe(rows[0].kinds[0].entries[0].tokens)
    expect(rows.flatMap(r => r.kinds).filter(k => k.key === 'skills')).toHaveLength(1)
  })

  it('carries a rewind\'s break with no prompt of its own to the next row', () => {
    const mark = (uuid, time, n) => human(uuid, time, n, { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
    const { later } = instructionSides(instructionRows(flatten([human('p1', 1, 1), reply('a1', 2), human('p2', 3, 2), mark('m', 4, 2), reply('a2', 5), skills('s', 6), human('p3', 7, 3)])))
    expect(tab(later, 'later-skills').rows.map(r => [r.at, !!r.divider])).toEqual([['s', true]])
    expect(notes(tab(later, 'prompts')).map(([, note]) => note)).toEqual([null, 'no longer in context', null])
  })

  it('tells what a rewind went back over is no longer in context', () => {
    const { start, later } = instructionSides(instructionRows(flatten([human('p1', 1, 1), reply('a1', 2), human('p2', 3, 2), reply('a2', 4), human('p3', 5, 2)])))
    expect(start).toEqual([])
    expect(notes(tab(later, 'prompts'))).toEqual([['p1 prompt', null], ['p2 prompt', 'no longer in context'], ['p3 prompt', null]])
  })

  it('sizes an image the user pasted and a skill\'s call with the body it loads', () => {
    const png   = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: btoa('\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x02\xee\0\0\0\x64') } } // 750 × 100
    const turns = flatten([
      { type: 'user', uuid: 'u', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: 'see' }, png] } },
      { type: 'assistant', uuid: 'a', timestamp: ts, message: { id: 'a', role: 'assistant', content: [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill: 'simplify' } }] } },
      { type: 'user', uuid: 'r', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 's', content: 'skill body' }] } },
    ])
    const sizes = Object.fromEntries(instructionRows(turns).flatMap(r => r.kinds.map(k => [k.key, k.entries.map(e => e.tokens)])))
    expect(sizes).toMatchObject({ attached: [100], loaded: [countTokens(JSON.stringify({ skill: 'simplify' })) + countTokens('skill body')] })
  })

  it('files what the user attached under their prompts, one document with it', () => {
    const { later } = instructionSides(instructionRows(flatten([
      att('selected_lines_in_ide', { filename: 'a.js', lineStart: 1, lineEnd: 2, content: 'code' }),
      { type: 'user', uuid: 'u', timestamp: ts, message: { role: 'user', content: 'fix it' } },
    ])))
    expect(later.map(t => [t.key, t.rows.map(r => r.kinds.map(k => k.key))])).toEqual([['prompts', [['attached', 'prompts']]]])
    const [{ docs: [doc] }] = sectionsOf(later[0])
    expect([doc.label, doc.parts.map(p => p.kind)]).toEqual(['fix it', ['prompts', 'attached']])
    expect(doc.tokens).toBe(doc.parts[0].tokens + doc.parts[1].tokens)
  })

  it('sections a tab\'s tree in the order Claude reads it: memory files by type, a listing by its items, the other instructions as they came', () => {
    const memory = (name, memory_type) => ({ ...strip(`/${name}`), name, memory_type, timestamp: at(1) })
    const loop   = [memory('a.md', 'User'), memory('/p/.claude/rules/r.md', 'Project'), memory('b.md', 'Project')]
    const { start, later } = instructionSides(instructionRows(flatten([skills('s1', 1), user('p1', 1), reply('a1', 2), { ...att('task_reminder'), timestamp: at(3) }], { loop })))
    const read = t => sectionsOf(t).map(s => [s.name, s.docs.map(d => d.items?.map(i => i.name) ?? d.name ?? d.kind)])
    expect(start.map(read)).toEqual([[['User', ['a.md']], ['Project', ['/p/.claude/rules/r.md', 'b.md']]], [[undefined, [['dataviz']]]]])
    expect(read(tab(later, 'later-messages'))).toEqual([[undefined, ['messages']]])
  })

  it('lists the tools of each later load under it', () => {
    const load = (n, ...names) => ({ ...strip('MCP Tools'), hash: `load${n}`, timestamp: at(n), items: names.map(name => ({ name, content: name })) })
    const { later } = instructionSides(instructionRows(flatten([user('p1', 1), reply('a1', 2), user('p2', 3), reply('a2', 4)], { loop: [{ ...strip('System Prompt'), timestamp: at(1) }, load(2, 'mcp__pw__click', 'mcp__pw__type'), load(4, 'mcp__docs__read')] })))
    const [{ docs }] = sectionsOf(tab(later, 'later-mcp'))
    expect(docs.map(d => d.items.map(i => i.name))).toEqual([['mcp__pw__click', 'mcp__pw__type'], ['mcp__docs__read']])
  })
})
