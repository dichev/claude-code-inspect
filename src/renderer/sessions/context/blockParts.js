import { countTokens } from '../../../shared/tokenizer/claudeTokenizer.js'
import { contentText } from '../view/transcript.js'
import { blockView, isCounted } from '../view/labels.js'

// How a context's blocks are sized offline, one way for whatever shows them (the Summary's contextParts, the Instructions tab): each by
// its text as the request sends it, a tool call's input as compact JSON, and its images. Encrypted thinking holds no text to size

const sized = new WeakMap() // an image's tokens, read once: a context is sized again at each row marked

// An image's tokens as the API counts them, about width × height / 750 once it's scaled down to fit 1568 pixels a side and
// 1.15 megapixels; from its PNG or JPEG header, the most it can cost where that can't be read
export function imageTokens(image) {
  if (!sized.has(image)) {
    const { source } = image
    const [w, h] = (source?.type === 'base64' && sizeOf(headOf(source.data))) || [1568, 1568]
    const scale  = Math.min(1, 1568 / Math.max(w, h), Math.sqrt(1_150_000 / (w * h)))
    sized.set(image, Math.round(w * h * scale * scale / 750))
  }
  return sized.get(image)
}

// An image's first bytes as a binary string, none where its data isn't base64 after all
function headOf(data) {
  try {
    return atob(data.slice(0, 80_000))
  } catch {
    return ''
  }
}

// [width, height] from an image's first bytes (a binary string): a PNG's header, a JPEG's frame; null for neither
function sizeOf(bytes) {
  const at  = i => bytes.charCodeAt(i)
  const u16 = i => at(i) << 8 | at(i + 1)
  if (bytes.startsWith('\x89PNG')) return [u16(16) << 16 | u16(18), u16(20) << 16 | u16(22)]
  if (at(0) !== 0xFF || at(1) !== 0xD8) return null
  for (let i = 2; i + 9 < bytes.length; i += 2 + u16(i + 2)) {
    if (at(i) !== 0xFF) return null
    const marker = at(i + 1)
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) return [u16(i + 7), u16(i + 5)] // a frame's start
  }
  return null
}

const part = (kind, text, images = []) => ({ kind, images, tokens: (text ? countTokens(text) : 0) + images.reduce((n, image) => n + imageTokens(image), 0) })

const result = content => part('Tool results', contentText(content), (Array.isArray(content) ? content : []).filter(c => c?.type === 'image'))

function partsOf(t, b) {
  if (t.role === 'compact') return [part('Compact summary', b.summary)]
  if (b.type === 'text') return [part(t.role === 'user' ? 'User messages' : t.role === 'assistant' ? 'Claude messages' : 'System messages', b.text)]
  if (b.type === 'structured_output') return [part('Claude messages', JSON.stringify(b.data))]
  if (b.type === 'thinking') return [part('Thinking', b.thinking)]
  if (b.type === 'tool_use') return [part('Tool calls', JSON.stringify(b.input)), result(b.result?.content)]
  if (b.type === 'tool_result') return [result(b.content)]
  if (b.type === 'skill') return [part('Tool results', b.text)]
  if (b.type === 'image') return [part('Attachments', '', [b])]
  if (isCounted(b)) return [part(t.role === 'system' ? 'System messages' : 'Attachments', blockView(b).body)]
  return []
}

// What the block `b` of the turn `t` adds to a context, as [{ kind, tokens, images }], a tool call's input and its result apart: `kind`
// as the Summary names it, `images` those its tokens take in. None for what adds nothing, or for a strip, sized by what it lists
export const blockParts = (t, b) => partsOf(t, b).filter(p => p.tokens > 0)

export const blockSize = (t, b) => blockParts(t, b).reduce((n, p) => n + p.tokens, 0)

// `estimates` (token counts) as they fit a part of the context whose `size` the API reports, as [fitted, rest]: cut down in proportion
// where they'd pass it, the `rest` what they leave of it unsplit
export function fitTo(size, estimates) {
  const total = estimates.reduce((a, n) => a + n, 0)
  const scale = total > size ? size / total : 1
  return [estimates.map(n => Math.round(n * scale)), Math.max(0, size - total)]
}
