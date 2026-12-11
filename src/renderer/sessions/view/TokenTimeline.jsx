import { useActivity } from '../../utils/activity.js'
import './TokenTimeline.css'

// A conversation row's place on the token timeline (the gutter of a `has-token-timeline` box, its row positioned): a dot at
// the row's own height, so it scrolls with the content, and the events named beside it. Either picks the row for the
// Summary. Only Claude's rows light up, while it's still working on them (a minute since); the row the Summary is read at
// (`marked`) is white
export default function TimelineMark({ group, marked, events = [], onPick }) {
  const still = group.kind === 'user' || group.kind === 'system'
  const live  = useActivity(Math.max(...group.turns.map(t => t.ts ?? 0))).includes('live') && !still
  const pick  = { onClick: onPick, 'data-tooltip-content': marked ? undefined : 'Show stats until this message' }
  return (
    <>
      <div className={`token-point pickable${live ? ' active live' : ''}${marked ? ' marked' : ''}`} {...pick}>
        <span className="token-point-dot" />
      </div>
      {events.length > 0 && <div className="token-events" {...pick}>{events.map(e => e.name).join(' · ')}</div>}
    </>
  )
}
