import { ByteBuilder, be, beBytes, concat, fromLatin1, fromUtf8, le, leBytes, matches, utf8, type Bytes } from './bytes'
import { ID3Tag } from './id3'
import {
  changedFields,
  coverArt,
  coverSize,
  emptyValues,
  leadingNumberText,
  numberAndTotal,
  numberKeepingTotal,
  offer,
  TAG_FIELDS,
  type CoverArt,
  type TagChanges,
  type TagField,
  type TagValues,
} from './tags'

/**
 * A FLAC file's metadata blocks, changed in place: Vorbis comments and
 * pictures are rewritten, every other block is kept as it was. A port of
 * Kultr for iOS's FLACTags.swift.
 */
export interface FLACBlock {
  type: number
  data: Bytes
}

export interface Comments {
  vendor: Bytes
  entries: string[]
}

export const STREAM_INFO = 0
export const PADDING = 1
export const SEEK_TABLE = 3
export const VORBIS_COMMENT = 4
export const CUE_SHEET = 5
export const PICTURE = 6

const KEYS: Record<TagField, string[]> = {
  title: ['TITLE'],
  artist: ['ARTIST'],
  album: ['ALBUM'],
  albumArtist: ['ALBUMARTIST', 'ALBUM ARTIST', 'ALBUM_ARTIST'],
  track: ['TRACKNUMBER'],
  disc: ['DISCNUMBER'],
  year: ['DATE', 'YEAR'],
  genre: ['GENRE'],
  lyrics: ['LYRICS', 'UNSYNCEDLYRICS'],
}

export class FLACMetadata {
  constructor(
    /** Anything before "fLaC" (an ID3 tag some programs put there), kept as is. */
    public prefix: Bytes,
    public blocks: FLACBlock[],
    /** Where the audio frames start in the file this came from. */
    public audioOffset: number,
  ) {}

  static parse(b: Bytes): FLACMetadata | null {
    let offset = 0
    for (let tag = ID3Tag.parse(b, offset); tag; tag = ID3Tag.parse(b, offset)) offset += tag.length
    if (!matches(b, offset, 'fLaC')) return null
    const prefix = b.slice(0, offset)
    offset += 4
    const blocks: FLACBlock[] = []
    while (offset + 4 <= b.length) {
      const last = Boolean(b[offset] & 0x80)
      const type = b[offset] & 0x7f
      const length = be(b, offset + 1, 3)
      if (offset + 4 + length > b.length) return null
      if (type !== PADDING) blocks.push({ type, data: b.slice(offset + 4, offset + 4 + length) })
      offset += 4 + length
      if (last) break
    }
    if (blocks[0]?.type !== STREAM_INFO) return null
    return new FLACMetadata(prefix, blocks, offset)
  }

  get streamInfo(): Bytes {
    return this.blocks[0].data
  }

  // ------------------------------------------------------------ comments --

  get comments(): Comments {
    const block = this.blocks.find((entry) => entry.type === VORBIS_COMMENT)
    return block ? parseComments(block.data) : { vendor: utf8('Kultr'), entries: [] }
  }

  values(): TagValues {
    const values = emptyValues()
    const comments = this.comments
    for (const field of TAG_FIELDS) {
      const found = commentValues(comments, KEYS[field]).filter((value) => value.trim())
      if (!found.length) continue
      if (field === 'track' || field === 'disc') offer(values, field, leadingNumberText(found[0]))
      else if (field === 'artist' || field === 'genre' || field === 'albumArtist') offer(values, field, found.join('; '))
      else offer(values, field, found[0])
    }
    const pictures = this.blocks
      .filter((block) => block.type === PICTURE)
      .map((block) => parsePicture(block.data))
      .filter((p): p is NonNullable<ReturnType<typeof parsePicture>> => p !== null)
    const chosen = pictures.find((p) => p.type === 3) ?? pictures[0]
    values.cover = chosen ? coverArt(chosen.data, chosen.mime) : null
    return values
  }

  apply(changes: TagChanges): void {
    const fields = changedFields(changes)
    if (fields.length) {
      const comments = this.comments
      for (const [field, value] of fields) {
        const keys = KEYS[field]
        const old = commentValues(comments, keys)[0]
        comments.entries = comments.entries.filter((entry) => !keys.includes(keyOf(entry) ?? ''))
        if (!value) continue
        const key = keys[0]
        if (field === 'track' || field === 'disc') {
          // FLAC keeps totals in their own comment; only the number is written here.
          const typed = numberKeepingTotal(value, old)
          const [number, total] = numberAndTotal(typed)
          comments.entries.push(`${key}=${number ?? typed}`)
          if (total !== null) {
            const totalKey = field === 'track' ? 'TRACKTOTAL' : 'DISCTOTAL'
            comments.entries = comments.entries.filter((entry) => keyOf(entry) !== totalKey)
            comments.entries.push(`${totalKey}=${total}`)
          }
        } else {
          comments.entries.push(`${key}=${value}`)
        }
      }
      const data = renderComments(comments)
      const index = this.blocks.findIndex((block) => block.type === VORBIS_COMMENT)
      if (index >= 0) this.blocks[index] = { type: VORBIS_COMMENT, data }
      else this.blocks.splice(1, 0, { type: VORBIS_COMMENT, data })
    }
    const cover = changes.cover
    if (cover.kind === 'remove') this.blocks = this.blocks.filter((block) => block.type !== PICTURE)
    if (cover.kind === 'set') {
      this.blocks = this.blocks.filter((block) => block.type !== PICTURE)
      this.blocks.push({ type: PICTURE, data: renderPicture(cover.art) })
    }
  }

  /** The whole file: metadata, then `audio` (the frames, from the file this was read from or another). */
  render(audio: Bytes, padding = 4096): Bytes {
    const out = new ByteBuilder()
    out.push(this.prefix, utf8('fLaC'))
    const all = [...this.blocks, { type: PADDING, data: new Uint8Array(padding) }]
    all.forEach((block, index) => {
      const last = index === all.length - 1
      out.push([(last ? 0x80 : 0) | block.type], beBytes(Math.min(block.data.length, 0xffffff), 3), block.data)
    })
    out.push(audio)
    return out.bytes()
  }
}

/** The upper-cased key of a "KEY=value" comment. */
const keyOf = (entry: string): string | null => {
  const equals = entry.indexOf('=')
  return equals >= 0 ? entry.slice(0, equals).toUpperCase() : null
}

export function parseComments(b: Bytes): Comments {
  const vendorLength = le(b, 0, 4)
  if (4 + vendorLength + 4 > b.length) return { vendor: utf8('Kultr'), entries: [] }
  const vendor = b.slice(4, 4 + vendorLength)
  let i = 4 + vendorLength
  const count = le(b, i, 4)
  i += 4
  const entries: string[] = []
  for (let n = 0; n < Math.min(count, 10_000); n++) {
    const length = le(b, i, 4)
    i += 4
    if (length < 0 || i + length > b.length) break
    entries.push(fromUtf8(b.subarray(i, i + length)))
    i += length
  }
  return { vendor, entries }
}

export function renderComments(comments: Comments): Bytes {
  const out = new ByteBuilder()
  out.push(leBytes(comments.vendor.length, 4), comments.vendor, leBytes(comments.entries.length, 4))
  for (const entry of comments.entries) {
    const bytes = utf8(entry)
    out.push(leBytes(bytes.length, 4), bytes)
  }
  return out.bytes()
}

/** Every value of the comments named `keys` (case does not matter). */
export function commentValues(comments: Comments, keys: string[]): string[] {
  const wanted = keys.map((key) => key.toUpperCase())
  const out: string[] = []
  for (const entry of comments.entries) {
    const key = keyOf(entry)
    if (key !== null && wanted.includes(key)) out.push(entry.slice(entry.indexOf('=') + 1))
  }
  return out
}

export function parsePicture(b: Bytes): { type: number; mime: string | null; data: Bytes } | null {
  const type = be(b, 0, 4)
  let i = 4
  const mimeLength = be(b, i, 4)
  i += 4
  if (i + mimeLength > b.length) return null
  const mime = fromLatin1(b.subarray(i, i + mimeLength))
  i += mimeLength
  const descriptionLength = be(b, i, 4)
  i += 4 + descriptionLength + 16
  const length = be(b, i, 4)
  i += 4
  if (length <= 0 || i + length > b.length) return null
  const normalized = mime ? (mime.toLowerCase().includes('png') ? 'image/png' : 'image/jpeg') : null
  return { type, mime: normalized, data: b.slice(i, i + length) }
}

export function renderPicture(art: CoverArt): Bytes {
  const mime = utf8(art.mimeType)
  const size = coverSize(art)
  return concat([
    beBytes(3, 4), beBytes(mime.length, 4), mime, beBytes(0, 4),
    beBytes(size.width, 4), beBytes(size.height, 4), beBytes(24, 4), beBytes(0, 4),
    beBytes(art.data.length, 4), art.data,
  ])
}
