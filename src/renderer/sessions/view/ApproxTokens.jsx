import { fmtCompact } from '../../utils/formatting.js'

export default function ApproxTokens({ tokens, tip = 'Approx. tokens' }) {
  return tokens > 0 && <span className="instruction-tokens" data-tooltip-content={tip}><ApproxValue tokens={tokens} /></span>
}

// Every estimate in thousands, so a column reads at a glance: a two-digit one is just under the smallest step.
// The ~ or < and a leading 0 are dimmed, so down a column the digits that differ stand out
export function ApproxValue({ tokens }) {
  const [, lead, rest] = (tokens < 100 ? '< 0.1k' : `~ ${fmtCompact(tokens)}`).match(/^(\D*0?)(.*)$/)
  return <><span className="approx-dim">{lead}</span>{rest}</>
}
