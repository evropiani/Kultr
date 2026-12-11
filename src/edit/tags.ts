import { be, equalBytes, type Bytes } from './bytes'

/** The tag fields the editor shows and changes. */
export type TagField = 'title' | 'artist' | 'album' | 'albumArtist' | 'track' | 'disc' | 'year' | 'genre' | 'lyrics'

export const TAG_FIELDS: TagField[] = ['title', 'artist', 'album', 'albumArtist', 'track', 'disc', 'year', 'genre', 'lyrics']

/** The fields that belong to the whole album, for editing every song of one at once. */
export const ALBUM_FIELDS: TagField[] = ['album', 'albumArtist', 'year', 'genre']

/** A picture for inside a file. */
export interface CoverArt {
  data: Bytes
  mimeType: string
}

export function sniffImage(data: Bytes): string {
  return data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 ? 'image/png' : 'image/jpeg'
}

export function coverArt(data: Bytes, mimeType?: string | null): CoverArt {
  return { data, mimeType: mimeType ?? sniffImage(data) }
}

export const isPNG = (art: CoverArt) => art.mimeType === 'image/png'

/** Width and height, read from the PNG or JPEG header; zero when they can't be found. */
export function coverSize(art: CoverArt): { width: number; height: number } {
  const b = art.data.subarray(0, 64 * 1024)
  if (isPNG(art)) {
    // The IHDR chunk comes first: width and height right after its type.
    if (b.length < 24) return { width: 0, height: 0 }
    return { width: be(b, 16, 4), height: be(b, 20, 4) }
  }
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const marker = b[i + 1]
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) {
      i += marker === 0xff ? 1 : 2
      continue
    }
    const length = be(b, i + 2, 2)
    // Start-of-frame markers carry the size; C4, C8 and CC are other tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: be(b, i + 7, 2), height: be(b, i + 5, 2) }
    }
    i += 2 + Math.max(length, 2)
  }
  return { width: 0, height: 0 }
}

export const sameCover = (a: CoverArt | null | undefined, b: CoverArt | null | undefined): boolean =>
  !a || !b ? !a && !b : a.mimeType === b.mimeType && equalBytes(a.data, b.data)

/** What a file's tags say, field by field, as text the editor shows. */
export interface TagValues {
  fields: Partial<Record<TagField, string>>
  cover: CoverArt | null
}

export const emptyValues = (): TagValues => ({ fields: {}, cover: null })

/** Sets `field` unless it has a value already (formats can say the same thing twice). */
export function offer(values: TagValues, field: TagField, value: string | null | undefined): void {
  if (value == null || values.fields[field] !== undefined) return
  const trimmed = value.replace(/^[\s\u0000]+|[\s\u0000]+$/g, '')
  if (trimmed) values.fields[field] = trimmed
}

export const valueOf = (values: TagValues, field: TagField): string => values.fields[field] ?? ''

/** What happens to the picture inside a file. */
export type CoverChange = { kind: 'keep' } | { kind: 'remove' } | { kind: 'set'; art: CoverArt }

/** The changes to make: fields with their new text (empty removes the field), and the picture. */
export interface TagChanges {
  fields: Partial<Record<TagField, string>>
  cover: CoverChange
}

export const noChanges = (): TagChanges => ({ fields: {}, cover: { kind: 'keep' } })

export const isEmptyChanges = (changes: TagChanges): boolean =>
  Object.keys(changes.fields).length === 0 && changes.cover.kind === 'keep'

/** The fields changed, in the order the editor shows them. */
export const changedFields = (changes: TagChanges): [TagField, string][] =>
  TAG_FIELDS.filter((field) => changes.fields[field] !== undefined).map((field) => [field, changes.fields[field]!])

/** Only what differs between what the file said and what was typed. */
export function changesBetween(old: TagValues, next: TagValues): TagChanges {
  const changes = noChanges()
  for (const field of TAG_FIELDS) {
    const before = valueOf(old, field).trim()
    const typed = valueOf(next, field).trim()
    const after = field === 'lyrics' ? typed : typed.replace(/\r?\n/g, ' ')
    if (before !== after) changes.fields[field] = after
  }
  if (!sameCover(old.cover, next.cover)) {
    changes.cover = next.cover ? { kind: 'set', art: next.cover } : { kind: 'remove' }
  }
  return changes
}

/**
 * The number to write for a track or disc: what was typed, keeping the
 * total ("3/12") the file had when only the number was typed.
 */
export function numberKeepingTotal(typed: string, old: string | null | undefined): string {
  const value = typed.trim()
  if (!value || value.includes('/')) return value
  if (!old || !old.includes('/')) return value
  const total = old.slice(old.indexOf('/') + 1).trim()
  return total ? `${value}/${total}` : value
}

/** "3/12" → [3, 12]; "3" → [3, null]. */
export function numberAndTotal(text: string): [number | null, number | null] {
  const slash = text.indexOf('/')
  const first = (slash >= 0 ? text.slice(0, slash) : text).trim()
  const second = slash >= 0 ? text.slice(slash + 1).trim() : ''
  const number = /^\d+$/.test(first) ? Number(first) : null
  const total = /^\d+$/.test(second) ? Number(second) : null
  return [number, total]
}

/** "3/12" → "3", for showing a track or disc number. */
export function leadingNumberText(text: string | null | undefined): string | null {
  if (text == null) return null
  const match = /^\s*(\d+)/.exec(text)
  return match ? String(Number(match[1])) : null
}
