import {
  ByteBuilder,
  be,
  beBytes,
  concat,
  fourCCBytes,
  fromLatin1,
  fromUtf16,
  fromUtf8,
  latin1,
  latin1Lossy,
  matches,
  syncsafe,
  syncsafeBytes,
  utf16le,
  utf8,
  type Bytes,
} from './bytes'
import { genreOf } from '@/local/tags'
import { coverArt, emptyValues, leadingNumberText, numberKeepingTotal, offer, changedFields, type TagChanges, type TagValues } from './tags'

/**
 * An ID3v2 tag that can be read, changed and written again. Frames Kultr
 * doesn't edit are kept byte for byte. Writes version 2.3 when the file had
 * 2.3, otherwise 2.4. A port of Kultr for iOS's ID3Tag.swift.
 */
export interface ID3Frame {
  id: string
  /** The two flag bytes (2.3 and 2.4); zero for frames Kultr writes. */
  flags: [number, number]
  data: Bytes
}

export class ID3Tag {
  constructor(
    public version: 3 | 4 = 4,
    public frames: ID3Frame[] = [],
  ) {}

  // ------------------------------------------------------------- reading --

  /** The tag at `offset` and its whole length on disk, or null when there is none. */
  static parse(b: Bytes, offset = 0): { tag: ID3Tag; length: number } | null {
    if (offset < 0 || offset + 10 > b.length || !matches(b, offset, 'ID3')) return null
    const major = b[offset + 3]
    const flags = b[offset + 5]
    if (major < 2 || major > 4) return null
    const size = syncsafe(b, offset + 6)
    const footer = major === 4 && flags & 0x10 ? 10 : 0
    const total = 10 + size + footer
    if (offset + 10 + size > b.length) return null
    let body = b.subarray(offset + 10, offset + 10 + size)
    if (flags & 0x80 && major < 4) body = unsynchronise(body)
    let i = 0
    if (flags & 0x40) {
      if (major === 3) i = 4 + be(body, 0, 4)
      else if (major === 4) i = syncsafe(body, 0)
    }
    const frames: ID3Frame[] = []
    const wholeTagUnsynced = major === 4 && Boolean(flags & 0x80)
    while (i < body.length) {
      if (major === 2) {
        if (i + 6 > body.length || !isFrameId(body, i, 3)) break
        const id = String.fromCharCode(body[i], body[i + 1], body[i + 2])
        const length = be(body, i + 3, 3)
        if (length <= 0 || i + 6 + length > body.length) break
        const converted = convert22(id, body.slice(i + 6, i + 6 + length))
        if (converted) frames.push(converted)
        i += 6 + length
      } else {
        if (i + 10 > body.length || !isFrameId(body, i, 4)) break
        const id = String.fromCharCode(body[i], body[i + 1], body[i + 2], body[i + 3])
        const length = major === 4 ? syncsafe(body, i + 4) : be(body, i + 4, 4)
        if (length < 0 || i + 10 + length > body.length) break
        const frameFlags: [number, number] = [body[i + 8], body[i + 9]]
        let data: Bytes = body.slice(i + 10, i + 10 + length)
        if (major === 4) {
          // Undo per-frame unsynchronisation and drop the length indicator that goes with it.
          const unsynced = Boolean(frameFlags[1] & 0x02) || wholeTagUnsynced
          const packed = Boolean(frameFlags[1] & 0x0c)
          if (unsynced && !packed) {
            if (frameFlags[1] & 0x01 && data.length >= 4) data = data.slice(4)
            data = unsynchronise(data)
            frameFlags[1] &= ~0x03
          }
        }
        frames.push({ id, flags: frameFlags, data })
        i += 10 + length
      }
    }
    return { tag: new ID3Tag(major === 3 ? 3 : 4, frames), length: total }
  }

  framesOf(id: string): ID3Frame[] {
    return this.frames.filter((frame) => frame.id === id)
  }

  /** The text of the first frame `id` that has some. */
  rawText(id: string): string | null {
    for (const frame of this.framesOf(id)) {
      const text = frameText(frame)
      if (text) return text
    }
    return null
  }

  /** The values the editor shows. */
  values(): TagValues {
    const values = emptyValues()
    const first = (id: string) => this.rawText(id)
    offer(values, 'title', first('TIT2'))
    offer(values, 'artist', first('TPE1'))
    offer(values, 'album', first('TALB'))
    offer(values, 'albumArtist', first('TPE2'))
    offer(values, 'track', leadingNumberText(first('TRCK')))
    offer(values, 'disc', leadingNumberText(first('TPOS')))
    offer(values, 'year', first('TDRC') ?? first('TYER') ?? first('TORY') ?? first('TDOR'))
    const genre = first('TCON')
    offer(values, 'genre', genre ? genreOf(genre) : null)
    const lyrics = this.framesOf('USLT')[0]
    if (lyrics && lyrics.data.length > 4) {
      const encoding = lyrics.data[0]
      const textStart = afterTerminatedString(lyrics.data, 4, encoding)
      if (textStart < lyrics.data.length) offer(values, 'lyrics', decode(lyrics.data.subarray(textStart), encoding))
    }
    const pictures = this.framesOf('APIC')
      .map(picture)
      .filter((p): p is NonNullable<ReturnType<typeof picture>> => p !== null)
    const chosen = pictures.find((p) => p.type === 3) ?? pictures[0]
    values.cover = chosen ? coverArt(chosen.data, chosen.mime) : null
    return values
  }

  // ------------------------------------------------------------- writing --

  apply(changes: TagChanges): void {
    for (const [field, value] of changedFields(changes)) {
      switch (field) {
        case 'title':
          this.setText('TIT2', value)
          break
        case 'artist':
          this.setText('TPE1', value)
          break
        case 'album':
          this.setText('TALB', value)
          break
        case 'albumArtist':
          this.setText('TPE2', value)
          break
        case 'track':
          this.setText('TRCK', numberKeepingTotal(value, this.rawText('TRCK')))
          break
        case 'disc':
          this.setText('TPOS', numberKeepingTotal(value, this.rawText('TPOS')))
          break
        case 'genre':
          this.setText('TCON', value)
          break
        case 'year':
          this.remove(['TDRC', 'TYER', 'TDAT', 'TIME', 'TRDA'])
          if (value) {
            if (this.version === 3) this.setText('TYER', value.slice(0, 4))
            else this.setText('TDRC', value)
          }
          break
        case 'lyrics':
          this.remove(['USLT'])
          if (value) {
            const encoding = this.textEncoding(value)
            this.frames.push({
              id: 'USLT',
              flags: [0, 0],
              data: concat([[encoding], utf8('eng'), terminator(encoding), this.encode(value, encoding)]),
            })
          }
          break
      }
    }
    const cover = changes.cover
    if (cover.kind === 'remove') this.remove(['APIC'])
    if (cover.kind === 'set') {
      this.remove(['APIC'])
      this.frames.push({ id: 'APIC', flags: [0, 0], data: concat([[0], utf8(cover.art.mimeType), [0, 3, 0], cover.art.data]) })
    }
  }

  remove(ids: string[]): void {
    this.frames = this.frames.filter((frame) => !ids.includes(frame.id))
  }

  /** Replaces every frame `id` with one holding `value`; empty removes them. Keeps the frame's place. */
  setText(id: string, value: string): void {
    const position = this.frames.findIndex((frame) => frame.id === id)
    this.frames = this.frames.filter((frame) => frame.id !== id)
    if (!value) return
    const encoding = this.textEncoding(value)
    const frame: ID3Frame = { id, flags: [0, 0], data: concat([[encoding], this.encode(value, encoding)]) }
    if (position >= 0 && position <= this.frames.length) this.frames.splice(position, 0, frame)
    else this.frames.push(frame)
  }

  /** Latin-1 when the text fits; otherwise UTF-16 for 2.3 and UTF-8 for 2.4. */
  private textEncoding(text: string): number {
    if (latin1(text)) return 0
    return this.version === 3 ? 1 : 3
  }

  private encode(text: string, encoding: number): Bytes {
    if (encoding === 0) return latin1Lossy(text)
    if (encoding === 1) return concat([[0xff, 0xfe], utf16le(text)])
    return utf8(text)
  }

  /** The whole tag, with `padding` zero bytes for later edits. */
  render(padding = 2048): Bytes {
    const body = new ByteBuilder()
    for (const frame of this.frames) {
      const size = frame.data.length
      body.push(fourCCBytes(frame.id))
      body.push(this.version === 3 ? beBytes(size, 4) : syncsafeBytes(size))
      body.push(frame.flags.length === 2 ? frame.flags : [0, 0])
      body.push(frame.data)
    }
    body.push(new Uint8Array(Math.max(0, padding)))
    return concat([utf8('ID3'), [this.version, 0, 0], syncsafeBytes(body.length), body.bytes()])
  }
}

function isFrameId(b: Bytes, i: number, count: number): boolean {
  if (i + count > b.length) return false
  for (let k = 0; k < count; k++) {
    const c = b[i + k]
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39))) return false
  }
  return true
}

export function unsynchronise(data: Bytes): Bytes {
  const out = new Uint8Array(data.length)
  let n = 0
  for (let i = 0; i < data.length; i++) {
    out[n++] = data[i]
    if (data[i] === 0xff && i + 1 < data.length && data[i + 1] === 0x00) i++
  }
  return out.slice(0, n)
}

/** The 2.2 frames worth keeping, renamed to their 2.3/2.4 names. */
function convert22(id: string, data: Bytes): ID3Frame | null {
  const names: Record<string, string> = {
    TT2: 'TIT2', TP1: 'TPE1', TP2: 'TPE2', TAL: 'TALB', TRK: 'TRCK', TPA: 'TPOS',
    TYE: 'TYER', TCO: 'TCON', TCM: 'TCOM', TBP: 'TBPM', TEN: 'TENC', TT1: 'TIT1',
    TT3: 'TIT3', TP3: 'TPE3', TP4: 'TPE4', TPB: 'TPUB', TCR: 'TCOP', ULT: 'USLT', COM: 'COMM',
  }
  if (id === 'PIC' && data.length >= 5) {
    // 2.2 pictures name the format in three letters where 2.3 has a MIME type.
    const format = String.fromCharCode(data[1], data[2], data[3]).toUpperCase()
    const mime = format === 'PNG' ? 'image/png' : 'image/jpeg'
    return { id: 'APIC', flags: [0, 0], data: concat([[data[0]], utf8(mime), [0], data.subarray(4)]) }
  }
  const name = names[id]
  return name ? { id: name, flags: [0, 0], data } : null
}

/** The text of a text frame, its values joined with "; ". */
export function frameText(frame: ID3Frame): string | null {
  if (!frame.data.length) return null
  const strings = decodeList(frame.data.subarray(1), frame.data[0])
  const joined = strings.filter(Boolean).join('; ')
  return joined || null
}

/** Text in one of ID3's four encodings, split at its terminators. */
export function decodeList(bytes: Bytes, encoding: number): string[] {
  if (encoding === 1 || encoding === 2) {
    const parts: Bytes[] = []
    let start = 0
    let i = 0
    for (; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        parts.push(bytes.subarray(start, i))
        start = i + 2
      }
    }
    if (start < i) parts.push(bytes.subarray(start, i))
    return parts.map((part) => decode(part, encoding))
  }
  const parts: string[] = []
  let start = 0
  for (let i = 0; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === 0) {
      parts.push(decode(bytes.subarray(start, i), encoding))
      start = i + 1
    }
  }
  return parts
}

export function decode(bytes: Bytes, encoding: number): string {
  switch (encoding) {
    case 1:
      if (bytes[0] === 0xff && bytes[1] === 0xfe) return fromUtf16(bytes.subarray(2), true)
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return fromUtf16(bytes.subarray(2), false)
      return fromUtf16(bytes, true)
    case 2:
      return fromUtf16(bytes, false)
    case 3:
      return fromUtf8(bytes)
    default:
      return fromLatin1(bytes)
  }
}

const terminator = (encoding: number): number[] => (encoding === 1 || encoding === 2 ? [0, 0] : [0])

/** Where the text after an encoded, terminated string starts. */
export function afterTerminatedString(bytes: Bytes, start: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    for (let i = start; i + 1 < bytes.length; i += 2) if (bytes[i] === 0 && bytes[i + 1] === 0) return i + 2
    return bytes.length
  }
  for (let i = start; i < bytes.length; i++) if (bytes[i] === 0) return i + 1
  return bytes.length
}

export function picture(frame: ID3Frame): { type: number; mime: string | null; data: Bytes } | null {
  const b = frame.data
  if (b.length <= 4) return null
  const encoding = b[0]
  const mimeEnd = afterTerminatedString(b, 1, 0)
  const mime = fromLatin1(b.subarray(1, Math.max(1, mimeEnd - 1)))
  if (mimeEnd >= b.length) return null
  const type = b[mimeEnd]
  const dataStart = afterTerminatedString(b, mimeEnd + 1, encoding)
  if (dataStart >= b.length) return null
  const normalized = mime ? (mime.toLowerCase().includes('png') ? 'image/png' : 'image/jpeg') : null
  return { type, mime: normalized, data: b.slice(dataStart) }
}

/** The 128-byte ID3v1 tag at the end of old MP3s: title, artist, album and year are kept in step. */
export const ID3v1 = {
  range(b: Bytes): [number, number] | null {
    if (b.length < 128 || !matches(b, b.length - 128, 'TAG')) return null
    return [b.length - 128, b.length]
  },

  apply(changes: TagChanges, tag: Bytes): void {
    if (tag.length !== 128) return
    const put = (text: string, start: number, length: number) => {
      const bytes = latin1Lossy(text).subarray(0, length)
      for (let k = 0; k < length; k++) tag[start + k] = k < bytes.length ? bytes[k] : 0
    }
    const fields = changes.fields
    if (fields.title !== undefined) put(fields.title, 3, 30)
    if (fields.artist !== undefined) put(fields.artist, 33, 30)
    if (fields.album !== undefined) put(fields.album, 63, 30)
    if (fields.year !== undefined) put(fields.year.slice(0, 4), 93, 4)
  },
}
