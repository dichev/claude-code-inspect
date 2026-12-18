import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, Braces, History, Library, MessagesSquare } from 'lucide-react'
import ConversationView from './view/ConversationView.jsx'
import JsonlView from './view/JsonlView.jsx'
import RequestsView from './view/RequestsView.jsx'
import SessionSummary from './SessionSummary.jsx'
import { sessionEvents } from './events/sessionEvents.js'
import { contextWindow, flatten, FILTERS } from './view/transcript.js'
import { contextHolding } from './context/contextParts.js'
import { commandLine, parseCommand } from './view/labels.js'
import InstructionsView from './instructions/InstructionsView.jsx'
import MultiPicker from '../ui/MultiPicker.jsx'
import Toggle from '../ui/Toggle.jsx'
import Notice from '../ui/Notice.jsx'
import { ErrorMessage } from '../ui/Errors.jsx'
import UsageBehaviors from '../usage/UsageBehaviors.jsx'
import { useAgent } from '../agent/Agent.js'
import { useLocalStorage } from '../utils/useLocalStorage.js'
import './Session.css'

// Why a past period can be empty: Claude Code swept its logs. `settings` is the StatusBar's switch, offered when it would keep them longer
function SweptNotice({ settings }) {
  const { retentionDays: days, keepsLogs } = settings.status
  const fix = !keepsLogs && (
    <button className="button-primary" disabled={settings.busy} onClick={settings.toggle}>
      {settings.busy ? '…' : 'Turn on Claude settings'}
    </button>
  )
  return (
    <Notice icon={History} title={`Claude Code keeps only the last ${days} days of sessions`} action={fix} className="session-swept">
      Each time it starts, Claude Code deletes session logs older than {days} days, as set by <code>cleanupPeriodDays</code> in its
      settings.json. This app can only show the logs that are left.
      {fix && ' To keep sessions longer, raise that period to a year by turning on Claude settings.'}
    </Notice>
  )
}

// A session that sent no prompt opens with the command it ran (/usage), as typed
const typedCommand = text => { const c = parseCommand(text); return c && commandLine(c) }

const NOT_READ  = { key: null, meta: null, items: null, openingPrompt: null, instructions: {}, requestLog: null, debugLog: null, error: null }
const SLOW_READ = 300 // ms the last session stays in the pane before the next one shows as loading

// The session to show, with its read and the turns in it: the one picked, or the last one until that is read, so a switch doesn't flash
// an empty pane
function useShown({ meta, date, granularity }) {
  const [shown, setShown] = useState(NOT_READ)
  const filePath = meta?.filePath // not the session id, which can cover several transcripts
  const fileSize = meta?.fileSize
  const key      = `${filePath}|${date}|${granularity}` // what the read (and so an agent answer) covers
  const picked   = { key, meta, date, granularity }
  if (!meta && shown !== NOT_READ) setShown(NOT_READ) // nothing to hold until the next pick is read
  if (meta && shown.key === key && shown.meta !== meta) setShown({ ...shown, ...picked })

  // Re-read the whole session whenever it grows: rows are keyed by turn uuid, so
  // replacing `items` wholesale keeps the expanded/collapsed state of existing rows.
  useEffect(() => {
    if (!filePath) return
    let cancelled = false
    const opened = s => s.key === key ? s : { ...NOT_READ, key }
    const land   = patch => { if (!cancelled) setShown(s => ({ ...opened(s), ...patch })) }
    const slow   = setTimeout(() => setShown(opened), SLOW_READ)
    window.api.readSession(filePath, date || null, granularity).then(
      res => res && land({ ...res, instructions: res.instructions || {}, error: null }),
      error => land({ error }),
    )
    return () => { cancelled = true; clearTimeout(slow) }
  }, [key, filePath, date, granularity, fileSize])

  const view = shown.meta ? shown : { ...NOT_READ, ...picked }
  const { items, instructions } = view
  const turns = items ? flatten(items, instructions) : [] // here, not in Session, where the compiler can't memoize it
  return { ...view, turns }
}

// Re-applies a jump as the conversation's height changes, until it holds for a moment or the user scrolls, then calls `done`: a jump
// into the middle holds by scroll anchoring, but the end doesn't, as rows and their markdown keep mounting in view. Returns what stops it
function settle(pane, jump, done) {
  let timer
  const input = ['wheel', 'pointerdown', 'keydown', 'touchstart']
  const stop = () => { clearTimeout(timer); observer.disconnect(); input.forEach(e => pane.removeEventListener(e, finish)) }
  const finish = () => { stop(); done() }
  const observer = new ResizeObserver(() => {
    jump()
    clearTimeout(timer)
    timer = setTimeout(finish, 300)
  })
  observer.observe(pane.firstElementChild ?? pane) // calls back once at the start too
  input.forEach(e => pane.addEventListener(e, finish, { passive: true }))
  return stop
}

// Scrolls the conversation pane to its 'bottom' or the row of a turn's uuid; the first row to the very top, above which a banner can sit
const scrollPane = (pane, to, done) => settle(pane, () => {
  const row = pane.querySelector(`[data-turn="${to}"]`)
  if (to === 'bottom') pane.scrollTop = pane.scrollHeight
  else if (row === pane.querySelector('[data-turn]')) pane.scrollTop = 0
  else row?.scrollIntoView()
}, done)

// The first conversation row whose top is in the pane, by its first turn's uuid, so its dot on the token timeline shows; a row
// taller than the pane, the one across its top. null at the bottom
function topRow(pane) {
  if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) return null
  const box  = pane.getBoundingClientRect()
  const rows = [...pane.firstElementChild?.children ?? []].filter(el => el.dataset.turn) // not a nested conversation's
  const top  = el => el.getBoundingClientRect().top
  let lo = 0, hi = rows.length // binary search: the rows run down in order
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (top(rows[mid]) < box.top) lo = mid + 1
    else hi = mid
  }
  const row = lo < rows.length && top(rows[lo]) < box.bottom ? rows[lo] : rows[lo - 1]
  return row?.dataset.turn
}

const TABS = [
  { key: 'instructions', label: 'Instructions', icon: Library },
  { key: 'conversation', label: 'Conversation', icon: MessagesSquare },
  { key: 'jsonl', label: 'Raw Logs', icon: Braces },
  { key: 'requests', label: 'API Requests', icon: ArrowLeftRight },
]

export default function Session({ missing, onShowPeriodOf, ...picked }) {
  const shown                           = useShown(picked)
  const [mode, setMode]                 = useLocalStorage('session.view-mode', 'instructions')
  const [expandAll, setExpandAll]       = useState(null)
  const [filter, setFilter]             = useState([])
  const [query, setQuery]               = useState('') // the Raw Logs' filter
  const [at, setAt]                     = useState(null) // the conversation row the context is shown at (see contextAt): its first turn's uuid, null for the end
  const paneRef                         = useRef(null)
  const stopJump                        = useRef(null) // stops the jump still settling, for the next one; null when none is
  const frame                           = useRef(0)
  const opened                          = useRef(null) // the view the conversation was last opened at the end of
  const { key: viewKey, meta, date, granularity, items, turns, openingPrompt, instructions, requestLog, debugLog, error } = shown
  const { filePath, fileSize } = meta ?? {}
  const desktop = meta?.entrypoint === 'claude-desktop' // the capture proxy can't reach desktop sessions yet (see ProxySwitch)
  const agent = useAgent(viewKey, meta, shown)

  const [seenKey, setSeenKey] = useState(viewKey)
  if (seenKey !== viewKey) {
    setSeenKey(viewKey)
    setAt(null) // a view opens at the context now, also coming back to one
  }

  // A scroll of ours, not tracked as reading
  const scrollTo = (pane, to) => {
    stopJump.current?.()
    stopJump.current = scrollPane(pane, to, () => { stopJump.current = null })
  }

  // Shows the context at an event's row (its `at`, see sessionEvents), scrolling there while the Conversation tab shows.
  // The scroll it makes isn't tracked, so a row that can't reach the top (near the end) still shows the context picked
  const jump = ({ at: to }) => {
    setAt(to === 'bottom' ? null : to)
    const pane = paneRef.current
    if (pane) scrollTo(pane, to)
  }

  // Scrolling by hand shows the context at the row on top, once a frame
  const track = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (stopJump.current) return // a frame pending as a jump began
      const row = paneRef.current && topRow(paneRef.current)
      if (row !== undefined) setAt(row)
    })
  }

  // A conversation opens at its end, where the context shown is, once it's read; again on coming back to it from another tab or session
  useEffect(() => {
    const pane = paneRef.current
    if (!pane) opened.current = null // another tab, or none selected
    if (!pane || !items || opened.current === viewKey) return
    opened.current = viewKey
    scrollTo(pane, 'bottom')
  }, [items, mode, viewKey])

  if (!meta) { // `missing` explains an empty pane (unknown session / empty period / failed list); see App.jsx
    return (
      <div className="session-view empty">
        {missing?.error ? <ErrorMessage title={missing.text} error={missing.error} />
          : missing?.warn ? <Notice>{missing.text}</Notice>
          : missing?.text ? <div>{missing.text}{missing.swept && <SweptNotice settings={missing.swept} />}</div>
          : <UsageBehaviors date={date} granularity={granularity} />}
      </div>
    )
  }

  const loadError = error && <ErrorMessage title="Couldn't load this session" error={error} />
  const loading   = loadError || <div className="empty">Loading conversation…</div>
  const events    = sessionEvents(turns, meta)

  return (
    <div className="session-view">
      <div className="view-body">
        <div className="view-conversation">
          <div className="view-tab-pane">
            <div className="view-tab-pane-row">
              <div className="view-tab-pane-main">
                <div className="view-tabs-bar">
                  <div className="view-tabs">
                    {TABS.map(({ key, label, icon: Icon }) => (
                      <button
                        key={key}
                        type="button"
                        className={`view-tab${mode === key ? ' active' : ''}`}
                        onClick={() => { setMode(key); setAt(null) }}
                      ><Icon size={14} />{label}</button>
                    ))}
                  </div>
                  <div className="view-tabs-tools">
                    {mode === 'conversation' && <MultiPicker className="view-filter" options={FILTERS} value={filter} onChange={setFilter} allLabel="All messages" />}
                    {mode !== 'instructions' && <Toggle checked={!!expandAll} onChange={setExpandAll} label={mode === 'conversation' ? 'Expand all' : 'Full text'} />}
                  </div>
                </div>
                {/* keyed: each tab and session a pane of its own, at its own scroll */}
                {mode === 'conversation' ? (
                  <div key={`conversation|${viewKey}`} ref={paneRef} className="view-tab-pane-content" onScroll={track}>
                    {items ? <ConversationView
                               items={items} turns={turns} filePath={meta.parentFilePath ?? meta.filePath} expandAll={expandAll} filter={filter}
                               continuesFrom={meta.continuesFrom} continuesTo={meta.continuesTo} forkedFrom={meta.forkedFrom} forkedAt={meta.forkedAt}
                               onShowPeriodOf={onShowPeriodOf} mark={at} onMark={setAt} events={events} byAgent={meta.startedBy === 'agent'}
                             />
                           : loading}
                  </div>
                ) : mode === 'instructions' ? (
                  <div key={`instructions|${viewKey}`} className="view-tab-pane-content">
                    {items ? (
                      <InstructionsView
                        items={items} turns={turns} dir={meta.project} mark={at} onMark={setAt}
                        about={{ title: meta.customTitle || meta.aiTitle || meta.summary, prompt: openingPrompt ?? meta.firstUserPrompt ?? typedCommand(meta.firstUserCommand), byAgent: meta.startedBy === 'agent' }}
                        context={{ ...contextHolding(meta, turns, instructions, at), limit: contextWindow(meta.models), continuesFrom: meta.continuesFrom }}
                      />
                    ) : loading}
                  </div>
                ) : mode === 'jsonl' ? (
                  (!items && loadError) || <JsonlView key={viewKey} items={items} expandAll={expandAll} query={query} onQuery={setQuery} />
                ) : (
                  <RequestsView
                    filePath={filePath} items={items} date={date} granularity={granularity} fileSize={fileSize} desktop={desktop} expandAll={expandAll}
                  />
                )}
              </div>
              <SessionSummary
                key={viewKey} meta={meta} items={items} turns={turns} events={events} instructions={instructions} requestLog={requestLog} debugLog={debugLog}
                agent={agent} at={at} onJump={jump} breakdown={mode === 'conversation'} granularity={granularity}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
