// src/renderer/sessions/view/connectors.js: Claude Desktop's connectors, spelled by their id, read by the name atop their instructions
import { describe, it, expect } from 'vitest'
import { connectorNames, labelItems, labelText, mcpName, toolLabel } from '../src/renderer/sessions/view/connectors.js'
import { flatten } from '../src/renderer/sessions/view/transcript.js'
import { mcpSections } from '../src/shared/listings.js'

const id = '1a59c906-04da-521d-bda7-7f71b9f9e01c'
const blocks = [`## ${id}\nThis connector is named "Claude Docs", whatever its own instructions below say.\n\nDocs.`, '## claude.ai PubMed\nSearch papers.']
const delta = { type: 'attachment', uuid: 'a1', timestamp: '2026-12-14T10:00:00.000Z', attachment: { type: 'mcp_instructions_delta', addedNames: [id, 'claude.ai PubMed'], addedBlocks: blocks } }
const strip = { file_path: 'MCP Instructions', timestamp: '2026-12-14T10:00:00.000Z', ...mcpSections(blocks.join('\n\n')) }

describe('connectors', () => {
  it('names only the connectors whose instructions give a name, from the transcript\'s records or the requests\' strips', () => {
    expect(connectorNames([delta], [])).toEqual(new Map([[id, 'Claude Docs']]))
    expect(connectorNames([], [strip])).toEqual(new Map([[id, 'Claude Docs']]))
  })

  it('labels a named connector\'s tools and deferred group, and leaves the rest as they are', () => {
    const names = connectorNames([delta], [])
    expect(toolLabel(names, `mcp__${id}__batch`)).toBe('Claude Docs › batch')
    expect(toolLabel(names, 'mcp__claude_ai_PubMed__search')).toBe(null)
    expect(toolLabel(names, 'Read')).toBe(null)
    expect(labelText({ label: 'Claude Docs › batch', name: `mcp__${id}__batch` })).toBe(`Claude Docs › batch (mcp__${id}__batch)`)
    expect(labelText({ label: null, name: 'Read' })).toBe('Read')
    // the mcp__ name behind a name we infer: a labelled tool's own, a server's prefix where it's shown by another name
    expect(mcpName({ label: 'Claude Docs › batch', name: `mcp__${id}__batch` })).toBe(`mcp__${id}__batch`)
    expect(mcpName({ name: 'Claude Docs', server: id })).toBe(`mcp__${id}__`)
    expect(mcpName({ name: 'claude.ai PubMed', server: 'claude.ai PubMed' })).toBe('mcp__claude_ai_PubMed__')
    expect(mcpName({ name: 'pycharm', server: 'pycharm' })).toBe(null)
    expect(mcpName({ name: 'Read' })).toBe(null)
    const tools = { file_path: 'MCP Tools', items: [{ name: `mcp__${id}__batch`, content: 'b' }, { name: 'mcp__ide__diff', content: 'd' }] }
    expect(labelItems(names, tools).items.map(i => i.label)).toEqual(['Claude Docs › batch', null])
    const deferred = { file_path: 'Deferred Tools', items: [{ name: 'System', content: '' }, { name: `${id} MCP`, serverKey: id, content: '' }] }
    expect(labelItems(names, deferred).items.map(i => i.label)).toEqual([null, 'Claude Docs MCP'])
    expect(labelItems(names, strip).items.map(i => i.label)).toEqual([null, null]) // its sections are named already
  })

  it('labels the tool calls and listed tools of a session as flatten reads it', () => {
    const call = { type: 'assistant', uuid: 'c1', timestamp: '2026-12-14T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: `mcp__${id}__batch`, input: {} }] } }
    const tools = { file_path: 'MCP Tools', timestamp: '2026-12-14T10:00:00.500Z', items: [{ name: `mcp__${id}__batch`, content: 'b' }] }
    const turns = flatten([delta, call], { loop: [tools] })
    const all = turns.flatMap(t => t.blocks)
    expect(all.find(b => b.type === 'tool_use').label).toBe('Claude Docs › batch')
    expect(all.find(b => b.type === 'instruction').it.items[0].label).toBe('Claude Docs › batch')
  })

  it('names a server row spelled by its id where only a request\'s strip named its connector', () => {
    const prompt = { type: 'user', uuid: 'p1', timestamp: '2026-12-14T10:00:01.000Z', message: { role: 'user', content: 'hi' } }
    const mcp = [{ startedAt: '2026-12-14T10:00:00.000Z', servers: [{ key: id, name: id, status: 'connected' }] }]
    const turns = flatten([prompt], { loop: [strip], mcp })
    expect(turns.flatMap(t => t.blocks).find(b => b.type === 'mcp').turn.servers[0].name).toBe('Claude Docs')
  })
})
