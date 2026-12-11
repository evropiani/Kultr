import { ByteBuilder, be, beBytes, concat, damaged, fourCC, fourCCBytes, fromUtf8, le, leBytes, matches, nothingLeft, utf8, type Bytes } from './bytes'
import { ID3Tag } from './id3'
import type { Span } from './plan'
import { changedFields, emptyValues, leadingNumberText, offer, type TagChanges, type TagField, type TagValues } from './tags'

/**
 * WAV and AIFF files: cut sample-exactly by copying the kept samples (no
 * re-encoding at all), and tagged through their ID3 chunk and, in WAV, the
 * INFO list. A port of Kultr for iOS's PCMAudio.swift.
 */
export interface Chunk {
  id: string
  content: Bytes
}

export interface Layout {
  aiff: boolean
  formType: string
  chunks: Chunk[]
  sampleRate: number
  blockAlign: number
}

export function pcmLayout(b: Bytes): Layout | null {
  let aiff: boolean
  if (matches(b, 0, 'RIFF') && matches(b, 8, 'WAVE')) aiff = false
  else if (matches(b, 0, 'FORM') && (matches(b, 8, 'AIFF') || matches(b, 8, 'AIFC'))) aiff = true
  else return null
  const chunks: Chunk[] = []
  let offset = 12
  while (offset + 8 <= b.length) {
    const id = fourCC(b, offset)
    // A data chunk written while recording can claim more than the file holds.
    const size = Math.min(aiff ? be(b, offset + 4, 4) : le(b, offset + 4, 4), b.length - offset - 8)
    chunks.push({ id, content: b.subarray(offset + 8, offset + 8 + size) })
    offset += 8 + size + (size & 1)
  }
  let rate = 0
  let align = 0
  if (aiff) {
    const comm = chunks.find((chunk) => chunk.id === 'COMM')?.content
    if (!comm || comm.length < 18) return null
    const channels = be(comm, 0, 2)
    const bits = be(comm, 6, 2)
    rate = extended(comm, 8)
    align = channels * Math.ceil(bits / 8)
    if (matches(b, 8, 'AIFC') && comm.length >= 22) {
      const compression = fourCC(comm, 18)
      if (!['NONE', 'sowt', 'twos', 'fl32', 'FL32', 'fl64', 'FL64', 'raw '].includes(compression)) return null
    }
  } else {
    const fmt = chunks.find((chunk) => chunk.id === 'fmt ')?.content
    if (!fmt || fmt.length < 16) return null
    let format = le(fmt, 0, 2)
    if (format === 0xfffe && fmt.length >= 26) format = le(fmt, 24, 2)
    if (format !== 1 && format !== 3) return null
    rate = le(fmt, 4, 4)
    align = le(fmt, 12, 2)
  }
  if (rate <= 0 || align <= 0) return null
  return { aiff, formType: fourCC(b, 8), chunks, sampleRate: rate, blockAlign: align }
}

/** An 80-bit extended float, which is how AIFF writes its sample rate. */
export function extended(b: Bytes, i: number): number {
  if (i + 10 > b.length) return 0
  const exponent = ((b[i] & 0x7f) << 8) | b[i + 1]
  const mantissa = be(b, i + 2, 4) * 2 ** 32 + be(b, i + 6, 4)
  if (exponent === 0 && mantissa === 0) return 0
  const sign = b[i] & 0x80 ? -1 : 1
  return sign * mantissa * 2 ** (exponent - 16383 - 63)
}

export function renderLayout(layout: Layout): Bytes {
  const body = new ByteBuilder()
  body.push(fourCCBytes(layout.formType))
  for (const chunk of layout.chunks) {
    body.push(fourCCBytes(chunk.id), layout.aiff ? beBytes(chunk.content.length, 4) : leBytes(chunk.content.length, 4), chunk.content)
    if (chunk.content.length & 1) body.push([0])
  }
  const size = layout.aiff ? beBytes(body.length, 4) : leBytes(body.length, 4)
  return concat([fourCCBytes(layout.aiff ? 'FORM' : 'RIFF'), size, body.bytes()])
}

/** The length in milliseconds, from the size of the sound. */
export function pcmDurationMs(b: Bytes): number {
  const layout = pcmLayout(b)
  if (!layout) return 0
  const data = layout.chunks.find((chunk) => chunk.id === (layout.aiff ? 'SSND' : 'data'))?.content
  if (!data) return 0
  const header = layout.aiff ? 8 + be(data, 0, 4) : 0
  return Math.round((Math.floor(Math.max(0, data.length - header) / layout.blockAlign) * 1000) / layout.sampleRate)
}

// -------------------------------------------------------------------- cut --

export function cutPCM(b: Bytes, kept: Span[]): Bytes {
  const layout = pcmLayout(b)
  if (!layout) throw damaged()
  const dataId = layout.aiff ? 'SSND' : 'data'
  const dataIndex = layout.chunks.findIndex((chunk) => chunk.id === dataId)
  if (dataIndex < 0) throw damaged()
  const content = layout.chunks[dataIndex].content
  const header = layout.aiff ? 8 + be(content, 0, 4) : 0
  if (header > content.length) throw damaged()
  const frames = Math.floor((content.length - header) / layout.blockAlign)
  const samples = new ByteBuilder()
  let keptFrames = 0
  for (const [fromMs, toMs] of kept) {
    const from = Math.min(frames, Math.round((fromMs * layout.sampleRate) / 1000))
    const to = Math.min(frames, Math.round((toMs * layout.sampleRate) / 1000))
    if (to <= from) continue
    samples.push(content.subarray(header + from * layout.blockAlign, header + to * layout.blockAlign))
    keptFrames += to - from
  }
  if (keptFrames <= 0) throw nothingLeft()
  layout.chunks[dataIndex] = { id: dataId, content: layout.aiff ? concat([beBytes(0, 4), beBytes(0, 4), samples.bytes()]) : samples.bytes() }
  const comm = layout.chunks.findIndex((chunk) => chunk.id === 'COMM')
  if (layout.aiff && comm >= 0) {
    const copy = layout.chunks[comm].content.slice()
    copy.set(beBytes(keptFrames, 4), 2)
    layout.chunks[comm] = { id: 'COMM', content: copy }
  }
  // Markers and loop points would point at the wrong places now.
  layout.chunks = layout.chunks.filter((chunk) => !['cue ', 'smpl', 'MARK', 'INST', 'inst', 'fact'].includes(chunk.id))
  return renderLayout(layout)
}

// ------------------------------------------------------------------- tags --

const INFO_IDS: Partial<Record<TagField, string>> = {
  title: 'INAM',
  artist: 'IART',
  album: 'IPRD',
  genre: 'IGNR',
  year: 'ICRD',
  track: 'ITRK',
}

const isID3 = (id: string) => id === 'id3 ' || id === 'ID3 '
const isInfo = (chunk: Chunk) => chunk.id === 'LIST' && matches(chunk.content, 0, 'INFO')

export function infoEntries(content: Bytes): { id: string; value: Bytes }[] {
  const entries: { id: string; value: Bytes }[] = []
  let i = 4
  while (i + 8 <= content.length) {
    const id = fourCC(content, i)
    const size = Math.min(le(content, i + 4, 4), content.length - i - 8)
    entries.push({ id, value: content.slice(i + 8, i + 8 + size) })
    i += 8 + size + (size & 1)
  }
  return entries
}

export function pcmValues(b: Bytes): TagValues {
  const layout = pcmLayout(b)
  if (!layout) return emptyValues()
  const id3 = layout.chunks.find((chunk) => isID3(chunk.id))
  const values = (id3 && ID3Tag.parse(id3.content)?.tag.values()) || emptyValues()
  const list = layout.chunks.find(isInfo)
  if (list) {
    const entries = infoEntries(list.content)
    for (const [field, id] of Object.entries(INFO_IDS) as [TagField, string][]) {
      const entry = entries.find((e) => e.id === id)
      if (!entry) continue
      const text = fromUtf8(entry.value)
      offer(values, field, field === 'track' ? leadingNumberText(text) : text)
    }
  }
  return values
}

export function applyPCMTags(changes: TagChanges, b: Bytes): Bytes {
  const layout = pcmLayout(b)
  if (!layout) throw damaged()
  const id3Index = layout.chunks.findIndex((chunk) => isID3(chunk.id))
  const tag = (id3Index >= 0 && ID3Tag.parse(layout.chunks[id3Index].content)?.tag) || new ID3Tag(4)
  tag.apply(changes)
  const rendered = tag.render(0)
  if (id3Index >= 0) layout.chunks[id3Index] = { id: layout.chunks[id3Index].id, content: rendered }
  else layout.chunks.push({ id: layout.aiff ? 'ID3 ' : 'id3 ', content: rendered })
  const infoIndex = layout.chunks.findIndex(isInfo)
  if (infoIndex >= 0) {
    let entries = infoEntries(layout.chunks[infoIndex].content)
    for (const [field, value] of changedFields(changes)) {
      const id = INFO_IDS[field]
      if (!id) continue
      const position = entries.findIndex((e) => e.id === id)
      entries = entries.filter((e) => e.id !== id)
      if (!value) continue
      const entry = { id, value: concat([utf8(value), [0]]) }
      if (position >= 0 && position <= entries.length) entries.splice(position, 0, entry)
      else entries.push(entry)
    }
    const content = new ByteBuilder()
    content.push(fourCCBytes('INFO'))
    for (const entry of entries) {
      content.push(fourCCBytes(entry.id), leBytes(entry.value.length, 4), entry.value)
      if (entry.value.length & 1) content.push([0])
    }
    layout.chunks[infoIndex] = { id: 'LIST', content: content.bytes() }
  }
  return renderLayout(layout)
}
