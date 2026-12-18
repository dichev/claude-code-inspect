import { useRef, useState } from 'react'
import { format } from 'date-fns'
import { Bot, Terminal } from 'lucide-react'
import { heldTokens, instructionRows, instructionSides, listingOf, sectionsOf } from './instructionRows.js'
import { conversationTabs, conversationTokens, encryptedThinking } from './conversation.js'
import { Block, OldCliNotice } from '../view/ConversationView.jsx'
import { McpName } from '../view/McpConnections.jsx'
import ApproxTokens, { ApproxValue } from '../view/ApproxTokens.jsx'
import { groupTurns, rowIndex } from '../view/transcript.js'
import { contextHeld } from '../context/contextHeld.js'
import { fitTo } from '../context/blockParts.js'
import { isPath, pathLabel } from '../view/labels.js'
import { mcpName } from '../view/connectors.js'
import PathLabel from '../../ui/PathLabel.jsx'
import Markdown from '../../ui/Markdown.jsx'
import { fmtCompact } from '../../utils/formatting.js'
import { countTokens } from '../../../shared/tokenizer/claudeTokenizer.js'
import { useLocalStorage } from '../../utils/useLocalStorage.js'
import { useMouseFontScale } from '../../utils/useMouse.js'
import './InstructionsView.css'

// The session's instructions (see instructions.js) and the context they're part of, as documents to read beside a tree of them, in three
// sides picked atop it: the initial instructions, a bar of them by kind and each kind a tab; those loaded later (see instructionSides), a
// bar of what the context holding the `mark` keeps of them and a tab of the user's prompts and one of each other group; and
// everything else in that `context` (see contextHolding), a bar of all that fills it and a tab of each kind of the conversation.
// A `mark` past the start, while a start tab shows, switches to the first later tab. A document's path inside `dir` (the session's)
// shows relative to it. The initial side opens on what the session is `about` in their place, no tab picked: its title and first prompt.
// The side and tab picked stay so in the next session, one without that tab showing the side's first view
export default function InstructionsView({ items, turns, dir, context, about, mark = null, onMark }) {
  const groups              = groupTurns(turns)
  const end                 = contextHeld(turns)
  const rows                = instructionRows(turns, groups, end)
  const { start, later }    = instructionSides(rows)
  const talk                = conversationTabs(turns, groups, end)
  const [picked, setPicked] = useLocalStorage('session.instructions-tab', { side: 'initial', tab: null }) // tab null: the side's first view
  const [seen, setSeen]     = useState(mark)
  const [scale, zoomRef]    = useMouseFontScale('font-scale.instructions')
  const sides  = [{ key: 'initial', tabs: start }, { key: 'later', tabs: later }, { key: 'rest', tabs: [...talk, UNSPLIT] }] // a bar's share of a side whole has its key
  const filled = sides.filter(s => s.tabs.length)
  const side   = filled.find(s => s.key === picked.side) ?? filled[0]
  const intro  = Boolean(side === sides[0] && (about.title || about.prompt)) // what the session is about, the initial side's first view
  const shown  = side.tabs.find(t => t.key === picked.tab) ?? (intro ? null : side.tabs[0])
  const pick   = key => setPicked(sides.some(s => s.key === key) ? { side: key, tab: null } : { side: side.key, tab: key }) // a side, or a tab of the one shown
  const marked = mark == null ? -1 : rowIndex(groups, mark)
  const at     = marked < 0 ? groups.length - 1 : marked // the conversation row whose context shows, the end's where none is marked
  if (seen !== mark) {
    setSeen(mark)
    if (marked >= 0 && side.key === 'initial' && later.length && marked >= later[0].rows[0].index) pick('later')
  }
  const point    = side.key !== 'initial' && (context.point.turns === turns ? end : contextHeld(context.point.turns)) // the initial side's bar is its own tabs
  const held     = point ? heldTokens(rows, point) : {}
  const initial  = { key: 'initial', name: SIDES.initial, tokens: held.initial }
  const kept     = later.map(t => ({ key: t.key, name: t.name, tint: t.tint, tokens: held[t.key] ?? 0 })) // the later instructions the context holds
  const parts    = side.key === 'initial' ? start : side.key === 'later' ? [initial, ...kept]
    : heldParts([initial, { key: 'later', name: SIDES.later, tokens: sum(kept) }], talk, conversationTokens(point), context.point.size)
  const sections = shown && shown !== UNSPLIT && sectionsOf(shown)
  const limit    = fmtCompact(context.limit).replace('.0', '')
  const atMark   = marked >= 0 && ` at ${format(groups[marked].turns[0].ts, 'HH:mm')}`
  return (
    <div ref={zoomRef} className="instructions-view" style={{ '--font-scale': scale }}>
      <OldCliNotice items={items} />
      <section className="instructions-top">
        <div className="instructions-sides" role="tablist">
          {filled.map(s => (
            <button key={s.key} type="button" role="tab" aria-selected={s === side} onClick={() => s !== side && pick(s.key)}>{SIDES[s.key]}</button>
          ))}
          {side.key === 'initial' ? <span><ApproxValue tokens={sum(parts)} /></span>
            : side.key === 'later' ? <span><ApproxValue tokens={sum(kept)} /> in context{atMark}</span>
            : <span>context {context.rough && '~ '}{fmtCompact(context.point.size)} of {limit} tokens{atMark}</span>}
        </div>
        <ContextBar parts={parts} tabs={side.tabs} shown={shown?.key} onPick={pick} />
        <Tabs tabs={side.tabs} about={intro && about} shown={shown} onPick={pick} />
        {!shown ? <About {...about} />
          : sections ? <Documents key={shown.key} sections={sections} dir={dir} at={at} onMark={side.key === 'initial' ? undefined : onMark} />
          : <Unsplit tokens={parts.find(p => p.key === UNSPLIT.key).tokens} thinking={encryptedThinking(point)} continuesFrom={context.continuesFrom} />}
      </section>
    </div>
  )
}

const SIDES = { initial: 'Initial instructions', later: 'Later instructions', rest: 'Everything else' }

// The session's first prompt whole, as the conversation shows the user's (its You row's look), an agent's told apart, beside
// it the session's title, where it has one, and at the right its size
function About({ title, prompt, byAgent }) {
  if (!title && !prompt) return null
  const [Icon, author] = byAgent ? [Bot, 'Initial prompt'] : [Terminal, 'Your initial prompt']
  return (
    <header className="instructions-about msg-user">
      <div className="msg-header">
        {prompt && <><Icon className="msg-icon" /><span className="msg-author">{author}</span></>}
        {title && <span className="instructions-title msg-time" data-tooltip-content={title} data-tip-if-truncated>{title}</span>}
        <ApproxTokens tokens={countTokens(prompt)} />
      </div>
      {prompt && <Markdown className="block-text you-box" text={prompt.trim()} autoFence />}
    </header>
  )
}

const sum = parts => parts.reduce((n, p) => n + p.tokens, 0)

const UNSPLIT = { key: 'conversation', name: 'Unsplit' } // the bar's share of what the transcript can't tell apart, a tab to explain it

// What the Unsplit share holds: what the API adds, the thinking it holds encrypted, the session's part before the period where it continued
function Unsplit({ tokens, thinking, continuesFrom }) {
  const lines = [
    `**~ ${fmtCompact(tokens)} tokens** of the context that the transcript can't tell apart:`,
    '- **What the API adds itself**: the framing around each message, tool call and result, and the tools\' and system prompt\'s wrapping',
    thinking && `- **Claude's encrypted thinking**: ${thinking} block${thinking > 1 ? 's' : ''} still in it, logged with no text to show or count`,
    continuesFrom && `- **The session before this period**: it continued from ${format(continuesFrom, 'MMM d')}, and what it said then, still in the context, isn't loaded here`,
    '- **The other shares\' error**: they are estimated offline, the context\'s size is the one the API reports',
  ]
  return <article className="instructions-doc"><Markdown text={lines.filter(Boolean).join('\n')} /></article>
}

// What fills a context of `size` tokens, as the bar parts of everything else: the instructions it holds, the initial and the later each
// whole (`parts`, see heldTokens); the conversation's tabs (`talk`) as what's left, their estimates (`talked`, see conversationTokens) fit to
// it (see fitTo); and the rest unsplit, all estimated where the size is the API's
const heldParts = (parts, talk, talked, size) => {
  const [fitted, rest] = fitTo(Math.max(0, size - sum(parts)), talk.map(t => talked[t.key]))
  const told = talk.map((t, i) => ({ key: t.key, name: t.name, tokens: fitted[i] }))
  const note = "What the API adds itself, Claude's encrypted thinking, and what the transcript doesn't hold, as a session's part before this period"
  return [...parts, ...told, { ...UNSPLIT, note, tokens: rest }]
}

const BAR_SCALE = 200_000 // the bar's full width, so sessions compare at a glance; past it, what comes last (the conversation) is cut

// A side's bar, a share for each of its `parts` (see heldParts on everything else), each picking its tab, the `shown` tab's marked; a share
// another side's tabs tell hatched
function ContextBar({ parts, tabs, shown, onPick }) {
  const shares = parts.filter(p => p.tokens > 0)
  const total  = sum(shares)
  const tip    = p => `${p.name}: ~ ${fmtCompact(p.tokens)} tokens${p.note ? `\n${p.note}` : ''}`
  const over   = total - BAR_SCALE // what the bar cuts, told at its right
  return (
    <div className="instructions-bar-row">
      <div className={`instructions-bar${over > 0 ? ' over' : ''}`}>
        {shares.map(p => (
          <span key={p.key} className={`tint-${p.tint ?? p.key}${tabs.some(t => t.key === p.key) ? '' : ' elsewhere'}`} aria-current={p.key === shown || undefined} onClick={() => onPick(p.key)} style={{ width: `${p.tokens / BAR_SCALE * 100}%` }} data-tooltip-content={tip(p)} />
        ))}
        <i className="instructions-bar-rest" />
      </div>
      {over > 0 && <span className="instructions-bar-more" data-tooltip-content={`~ ${fmtCompact(over)} tokens past the bar's ${fmtCompact(BAR_SCALE)}`}>+{fmtCompact(over)}</span>}
    </div>
  )
}

// A side's tabs; after them, set apart at the far right, where given, one of what the session is `about`, shown while none of them is:
// the prompt comes last, after all Claude reads ahead of it
const Tabs = ({ tabs, about, shown, onPick }) => (
  <div className="instructions-tabs" role="tablist">
    {tabs.map(tab => (
      <button key={tab.key} type="button" role="tab" aria-selected={tab === shown} className={`tint-${tab.tint ?? tab.key}`} onClick={() => onPick(tab.key)}>
        <span data-tooltip-content={tab.name} data-tip-if-truncated>{tab.name}</span>
      </button>
    ))}
    {about && <button type="button" role="tab" aria-selected={!shown} className="tint-prompts instructions-about" onClick={() => onPick(null)}><span>{about.prompt ? 'Prompt' : 'Title'}</span></button>}
  </div>
)

const isShownWhole = ({ type }) => type === 'text' || type === 'image'

// A tab's documents in full, one at a time beside a tree of them by section (see sectionsOf), a lone one too, so each tab reads alike.
// Where a pick marks its row (`onMark`), the Summary and the bar follow, and a row marked elsewhere (`at`, the conversation's) shows the
// last document at or before it; the initial side marks none and opens on its first
function Documents({ sections, dir, at, onMark }) {
  const [picked, setPicked] = useState(null)
  const docRef              = useRef(null)
  const docs   = sections.flatMap(s => s.docs)
  const latest = onMark && docs.reduce((last, d) => d.index <= at && d.index >= (last?.index ?? -1) ? d : last, null)
  const holds  = !onMark || picked?.index === at // a pick holds while its row stays marked
  const doc    = (holds && docs.find(d => d.key === picked?.key)) || latest || docs[0]
  const item   = picked?.key === doc.key ? picked.item : null // a tool defined anew is in several documents
  const pick   = (d, item = null) => {
    setPicked({ key: d.key, index: d.index, item })
    onMark?.(d.at)
    if (item != null) requestAnimationFrame(() => scrollToItem(docRef.current, item, d === doc))
  }
  const row    = d => (
    <div key={d.key}>
      {d.divider && <div className="tree-divider" data-tooltip-content={d.divider} data-tip-if-truncated>{d.divider}</div>}
      <button type="button" className={[d.items && 'tree-section-head', d.dim && 'dim'].filter(Boolean).join(' ') || undefined} aria-current={(d === doc && (!d.items || (onMark && item == null))) || undefined} onClick={() => pick(d)}>
        {onMark && <time>{format(d.ts, 'HH:mm')}</time>}
        <TreeLabel name={d.name ?? d.label} note={d.note} file={d.block?.it?.file_path} dir={dir} />
        <ApproxTokens tokens={d.tokens} />
      </button>
      {d.items && (
        <div className="tree-items">
          {d.items.map(({ name, label }) => (
            <button key={name} type="button" aria-current={(d === doc && name === item) || undefined} onClick={() => pick(d, name)}>{label ?? name}</button>
          ))}
        </div>
      )}
    </div>
  )
  return (
    <div className="instructions-docs">
      <article key={doc.key} ref={docRef} className="instructions-doc">
        {(doc.parts ?? [doc]).map((e, i) => <Entry key={i} entry={e} />)}
      </article>
      <nav className="instructions-tree">
        {sections.map(s => s.name ? (
          <div key={s.key}>
            <div className="tree-section-head"><span className="tree-label">{s.name}</span><ApproxTokens tokens={sum(s.docs)} /></div>
            <div className="tree-section-docs">{s.docs.map(row)}</div>
          </div>
        ) : s.docs.map(row))}
      </nav>
    </div>
  )
}

// Scrolls the document `el` to a listing's item, flashing it only where `flash`: a document just opened needs no pointer to it
function scrollToItem(el, name, flash) {
  const item = el?.querySelector(`[data-item="${CSS.escape(name)}"]`)
  if (!item) return
  el.scrollTop = item.offsetTop - 14 // the padding the document's first line has above it
  if (flash) item.animate([{ backgroundColor: getComputedStyle(item).getPropertyValue('--item-picked') }, { backgroundColor: 'transparent' }], { duration: 700, easing: 'ease-out' })
}

// A document's name in the tree, a path in short, a `file` inside `dir` by its path there even where named bare (AGENTS.md): tipped with
// its note, or with itself only while cut off, the document heading its absolute path
function TreeLabel({ name, note, file, dir }) {
  const inside = pathLabel(file ?? '', dir)
  const path   = inside && !isPath(inside) ? inside : pathLabel(name, dir)
  return (
    <span className="tree-label" data-tooltip-content={[path ?? name, note].filter(Boolean).join('\n')} data-tip-if-truncated={!note || undefined}>
      {path ? <PathLabel path={path} /> : name}
    </span>
  )
}

// What tells an entry apart over its text: when a prompt was sent, a file's absolute path (the system prompt's and a reminder's `file_path`
// is their name), what was attached to a prompt; then why the context no longer holds it
function headOf({ kind, label, note, ts, block }) {
  const path = block.it?.file_path
  const head = kind === 'prompts' ? format(ts, 'HH:mm:ss') : isPath(path ?? '') ? path : kind === 'attached' && !isShownWhole(block) && label
  return [head, note].filter(Boolean).join(' · ')
}

function Entry({ entry }) {
  const { kind, block, text, images } = entry
  const head = headOf(entry)
  return (
    <section>
      {head && <div className="instructions-doc-head">{head}</div>}
      {isShownWhole(block) ? <div className={kind === 'prompts' ? 'you-box' : undefined}><Block block={block} /></div>
        : text ? <Body entry={entry} />
        : !images?.length && kind !== 'attached' && <div className="empty">The transcript holds no text of it.</div>}
      {images?.map((image, i) => <Block key={i} block={image} />)}
    </section>
  )
}

function Body({ entry }) {
  const { block, view, kind, text } = entry
  const listing = listingOf(entry)
  if (listing) return (
    <>
      {listing.intro && <Markdown text={listing.intro} />}
      {listing.items.map(item => (
        <div key={item.name} className="instructions-item" data-item={item.name}>
          <div className="instructions-item-name">{item.label ?? item.name}</div>
          <McpName name={mcpName(item)} />
          <Markdown text={item.content} />
        </div>
      ))}
      {listing.outro && <Markdown text={listing.outro} />}
    </>
  )
  const markdown = view?.markdown
  if (kind === 'attached' && !markdown) return <pre>{text}</pre> // code, or a file's lines
  return <Markdown text={markdown ?? text} basePath={block.it?.file_path} autoFence={block.type !== 'instruction'} />
}
