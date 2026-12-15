import { describe, it, expect } from 'vitest'
import { flatten, groupTurns } from '../src/renderer/sessions/view/transcript.js'
import { conversationTabs, conversationTokens } from '../src/renderer/sessions/instructions/conversation.js'
import { contextHeld } from '../src/renderer/sessions/context/contextHeld.js'
import { countTokens } from '../src/shared/tokenizer/claudeTokenizer.js'

const ts   = '2026-12-08T10:00:00.000Z'
const u32  = n => String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
const png  = (w, h) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: btoa(`\x89PNG\r\n\x1a\n\0\0\0\rIHDR${u32(w)}${u32(h)}`) } })
const user = (uuid, content) => ({ type: 'user', uuid, timestamp: ts, message: { role: 'user', content } })
const said = (uuid, content) => ({ type: 'assistant', uuid, timestamp: ts, message: { id: uuid, role: 'assistant', content } })
const tabs = items => { const turns = flatten(items); return conversationTabs(turns, groupTurns(turns)) }
const docs = (list, key) => list.find(t => t.key === key)?.docs ?? []

describe('conversationTabs', () => {
  it('tells a tool call with its result, its input counted as sent and the result\'s images with its text', () => {
    const list = tabs([
      user('p', 'go'),
      said('a', [{ type: 'text', text: 'on it' }, { type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'a.png' } }]),
      user('r', [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'shot' }, png(750, 100)] }]),
    ])
    const input = JSON.stringify({ file_path: 'a.png' }, null, 2)
    const sent  = countTokens(JSON.stringify({ file_path: 'a.png' })) + countTokens('shot') + 100
    expect(list.map(t => t.key)).toEqual(['replies', 'calls'])
    expect(docs(list, 'calls').map(d => [d.label, d.tokens, d.images.length])).toEqual([['Read: a.png', sent, 1]])
    expect(docs(list, 'calls')[0].view.markdown).toBe(`**Input**\n\n\`\`\`json\n${input}\n\`\`\`\n\n**Output**\n\n\`\`\`\nshot\n\`\`\``)
  })

  it('tells a command\'s output among the notices, without its tags, and leaves the skill a call loads to the instructions', () => {
    const list = tabs([
      user('c', '<local-command-stdout>Set model to Fable</local-command-stdout>'),
      said('a', [{ type: 'tool_use', id: 's', name: 'Skill', input: { skill: 'simplify' } }]),
      user('r', [{ type: 'tool_result', tool_use_id: 's', content: 'skill body' }]),
    ])
    expect(list.map(t => t.key)).toEqual(['notices'])
    expect(docs(list, 'notices').map(d => [d.text, d.tokens])).toEqual([['Set model to Fable', countTokens('<local-command-stdout>Set model to Fable</local-command-stdout>')]])
  })

  it('counts by kind only what a compaction left', () => {
    const turns = flatten([
      said('a1', [{ type: 'text', text: 'before' }]),
      { ...user('s', 'summary'), isCompactSummary: true, parentUuid: 'b' },
      { type: 'system', subtype: 'compact_boundary', uuid: 'b', timestamp: ts, compactMetadata: { trigger: 'manual', preTokens: 10 } },
      said('a2', [{ type: 'text', text: 'after it' }]),
    ])
    expect(conversationTokens(contextHeld(turns)).replies).toBe(countTokens('after it'))
    expect(conversationTabs(turns, groupTurns(turns))[0].docs.map(d => d.dim)).toEqual([true, false])
  })
})
