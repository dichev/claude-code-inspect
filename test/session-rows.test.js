import { describe, it, expect } from 'vitest'
import { filterSessions, groupRuns } from '../src/renderer/sessions/sessionRows.js'

describe('groupRuns', () => {
  const MIN    = 60_000
  const parent = { sessionId: 'p', filePath: 'p.jsonl' }
  const agent  = (id, at) => ({ sessionId: id, filePath: `p/${id}.jsonl`, parentFilePath: 'p.jsonl', startedAt: at, lastActivityAt: at + MIN })
  const shape  = sessions => groupRuns(sessions).map(r => r.run ? `run of ${r.run.length}` : r.lone ? `lone ${r.session.sessionId}` : r.session.sessionId)

  it('folds a run of subagents under a header, but shows a run of one in its place', () => {
    expect(shape([parent, agent('a', 0), agent('b', 2 * MIN), agent('c', 60 * MIN)])).toEqual(['p', 'lone c', 'run of 2', 'a', 'b'])
  })
})

describe('filterSessions', () => {
  const session  = { sessionId: 'aaa-111', filePath: 'a.jsonl', project: 'D:\\AI\\claude-discover', projectShort: 'AI/claude-discover', aiTitle: 'Fix the filter' }
  const subagent = { sessionId: 'agent-1', parentSessionId: 'aaa-111', filePath: 'a/agent-1.jsonl', agentDescription: 'Explore' }
  const other    = { sessionId: 'bbb-222', filePath: 'b.jsonl', project: 'D:\\other', projectShort: 'other', aiTitle: 'Something else' }
  const found    = text => filterSessions([session, subagent, other], text).map(s => s.sessionId)

  it('gives every session for a blank filter', () => {
    expect(found('  ')).toEqual(['aaa-111', 'agent-1', 'bbb-222'])
  })

  it('finds by what names a session, in any case', () => {
    expect(found('fix THE')).toEqual(['aaa-111'])
  })

  it('finds a path typed with either slash', () => {
    expect(found('ai/claude')).toEqual(['aaa-111'])
    expect(found('AI\\claude')).toEqual(['aaa-111'])
  })

  it('lists a session with its subagents by its id', () => {
    expect(found('aaa-111')).toEqual(['aaa-111', 'agent-1'])
  })
})
