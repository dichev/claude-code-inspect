import { mcpSections, toolPrefix } from '../../../shared/listings.js'

// Claude Desktop spells a claude.ai connector's tools by its id (mcp__<id>__<tool>); the name atop its instructions (see
// mcpSections) reads them as `<name> › <tool>`, the real name dimmed atop its description (see mcpName). The real names stay what
// calls and counts match on, `label` only shows

// The connectors named in a session's MCP instructions, by the tool prefix of their id: from the requests' strips and the
// transcript's own records
export function connectorNames(items, strips) {
  const sections = [
    ...strips.filter(s => s.file_path === 'MCP Instructions').flatMap(s => s.items ?? []),
    ...items.filter(it => it.attachment?.type === 'mcp_instructions_delta').flatMap(it => mcpSections((it.attachment.addedBlocks ?? []).join('\n\n')).items),
  ]
  return new Map(sections.filter(s => s.server && s.name !== s.server).map(s => [toolPrefix(s.server), s.name]))
}

// A tool's name as `<connector> › <tool>`; null for a tool of no named connector
export function toolLabel(connectors, name) {
  const [, key, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? []
  return connectors.has(key) ? `${connectors.get(key)} › ${tool}` : null
}

// The mcp__ name behind a name we infer, dimmed atop its description: a labelled tool's own, or the tool prefix of a `server` shown by
// another name; null for none
export function mcpName({ label, name, server }) {
  if (label) return name
  const prefix = server && toolPrefix(server)
  return prefix && prefix !== name ? `mcp__${prefix}__` : null
}

// A server's identity, as its tools spell it: a server row's key, an instructions section's heading. Its name may be a connector's,
// which two servers can share
export const serverKey = s => toolPrefix(s.key ?? s.server ?? s.name)

// A tool's or listed item's name as text: its label with its real name beside it, for clarity
export const labelText = ({ label, name }) => label ? `${label} (${name})` : name

// A strip with its listed tools labelled: an MCP tool by toolLabel, a deferred roster's group by its connector
export function labelItems(connectors, it) {
  if (!connectors.size || !it.items) return it
  const label = i => connectors.has(i.serverKey) ? `${connectors.get(i.serverKey)} MCP` : toolLabel(connectors, i.name)
  return { ...it, items: it.items.map(i => ({ ...i, label: label(i) })) }
}
