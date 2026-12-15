import { describe, it, expect } from 'vitest'
import { blockParts, fitTo, imageTokens } from '../src/renderer/sessions/context/blockParts.js'
import { countTokens } from '../src/shared/tokenizer/claudeTokenizer.js'

const u32 = n => String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
const png = (w, h) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: btoa(`\x89PNG\r\n\x1a\n\0\0\0\rIHDR${u32(w)}${u32(h)}`) } })

describe('imageTokens', () => {
  it('counts width × height / 750, scaled down to fit 1568 pixels a side and 1.15 megapixels', () => {
    expect(imageTokens(png(750, 100))).toBe(100)
    expect(imageTokens(png(3136, 200))).toBe(Math.round(1568 * 100 / 750))
    expect(imageTokens(png(2000, 2000))).toBe(Math.round(1_150_000 / 750))
  })

  it('counts the most an image costs where its size can\'t be read', () => {
    expect(imageTokens({ type: 'image', source: { type: 'url', url: 'x' } })).toBe(Math.round(1_150_000 / 750))
    expect(imageTokens({ type: 'image', source: { type: 'base64', data: 'not base64!' } })).toBe(Math.round(1_150_000 / 750))
  })
})

describe('blockParts', () => {
  const read = (role, b) => blockParts({ role }, b).map(p => [p.kind, p.tokens, p.images.length])

  it('sizes a tool call\'s input as the compact JSON sent, apart from its result and the result\'s images', () => {
    const call = { type: 'tool_use', name: 'Read', input: { file_path: 'a.png' }, result: { content: [{ type: 'text', text: 'shot' }, png(750, 100)] } }
    expect(read('assistant', call)).toEqual([['Tool calls', countTokens('{"file_path":"a.png"}'), 0], ['Tool results', countTokens('shot') + 100, 1]])
  })

  it('tells a text by who said it, and an image the user pasted as an attachment', () => {
    const text = { type: 'text', text: 'hello there' }
    expect(['user', 'assistant', 'system'].map(role => read(role, text)[0][0])).toEqual(['User messages', 'Claude messages', 'System messages'])
    expect(read('user', png(750, 100))).toEqual([['Attachments', 100, 1]])
  })

  it('leaves out what adds nothing: thinking held encrypted, a call\'s missing result, a strip', () => {
    expect(read('assistant', { type: 'thinking', redacted: true })).toEqual([])
    expect(read('assistant', { type: 'tool_use', name: 'Read', input: {} }).map(([kind]) => kind)).toEqual(['Tool calls'])
    expect(read('system', { type: 'instruction', it: { file_path: 'System Prompt', content: 'be brief' } })).toEqual([])
  })
})

describe('fitTo', () => {
  it('leaves estimates short of the size as they are, the rest unsplit', () => {
    expect(fitTo(100, [30, 50])).toEqual([[30, 50], 20])
  })

  it('cuts estimates past the size down in proportion, leaving nothing unsplit', () => {
    expect(fitTo(100, [150, 50])).toEqual([[75, 25], 0])
    expect(fitTo(0, [150, 50])).toEqual([[0, 0], 0])
  })
})
