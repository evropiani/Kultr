import { ByteBuilder, EditError, be, beBytes, concat, damaged, fourCC, fourCCBytes, fromUtf8, utf8, type Bytes } from './bytes'
import { GENRES } from '@/local/tags'
import { changedFields, coverArt, emptyValues, isPNG, numberAndTotal, offer, type CoverArt, type TagChanges, type TagField, type TagValues } from './tags'
import { t } from '@/i18n'

/**
 * The iTunes-style item list of an MP4/M4A file (moov/udta/meta/ilst),
 * rewritten in place. When the movie box grows or shrinks and sits before
 * the audio, every chunk offset is moved by the same amount. A port of
 * Kultr for iOS's MP4Tags.swift.
 */
export interface Atom {
  type: string
  /** Where the atom (its header) starts, and its whole size. */
  start: number
  size: number
  headerSize: number
}

export const contentStart = (atom: Atom) => atom.start + atom.headerSize
export const atomEnd = (atom: Atom) => atom.start + atom.size

export function atoms(b: Bytes, from: number, to: number): Atom[] {
  const result: Atom[] = []
  let offset = from
  while (offset + 8 <= to) {
    let size = be(b, offset, 4)
    let header = 8
    if (size === 1) {
      if (offset + 16 > to) break
      size = be(b, offset + 8, 8)
      header = 16
    } else if (size === 0) {
      size = to - offset
    }
    if (size < header || offset + size > to) break
    result.push({ type: fourCC(b, offset + 4), start: offset, size, headerSize: header })
    offset += size
  }
  return result
}

export const childrenOf = (b: Bytes, parent: Atom) => atoms(b, contentStart(parent), atomEnd(parent))
export const childOf = (b: Bytes, parent: Atom, type: string) => childrenOf(b, parent).find((atom) => atom.type === type)

export function atomBytes(type: string, ...content: (Bytes | number[])[]): Bytes {
  const body = concat(content)
  return concat([beBytes(body.length + 8, 4), fourCCBytes(type), body])
}

/** Where a "meta" atom's children start: it is a full atom in M4A files, a plain one in QuickTime files. */
const metaChildrenStart = (b: Bytes, meta: Atom) =>
  fourCC(b, contentStart(meta) + 4) === 'hdlr' ? contentStart(meta) : contentStart(meta) + 4

interface Located {
  moov: Atom
  udta?: Atom
  meta?: Atom
  ilst?: Atom
}

function locate(b: Bytes): Located | null {
  const moov = atoms(b, 0, b.length).find((atom) => atom.type === 'moov')
  if (!moov) return null
  const found: Located = { moov }
  found.udta = childOf(b, moov, 'udta')
  if (found.udta) found.meta = childOf(b, found.udta, 'meta')
  if (found.meta) found.ilst = atoms(b, metaChildrenStart(b, found.meta), atomEnd(found.meta)).find((atom) => atom.type === 'ilst')
  return found
}

/** Whether the file is an MP4 at all ("ftyp" first). */
export const isMP4 = (b: Bytes) => fourCC(b, 4) === 'ftyp'

/** The sample entry of the first audio track: "mp4a" (AAC) or "alac". */
export function mp4Codec(b: Bytes): string | null {
  const moov = atoms(b, 0, b.length).find((atom) => atom.type === 'moov')
  if (!moov) return null
  for (const trak of childrenOf(b, moov)) {
    if (trak.type !== 'trak') continue
    let current: Atom | undefined = trak
    for (const name of ['mdia', 'minf', 'stbl', 'stsd']) current = current ? childOf(b, current, name) : undefined
    // stsd: version and flags, entry count, then the first entry's size and type.
    if (current && current.size >= 24) return fourCC(b, contentStart(current) + 12)
  }
  return null
}

// ---------------------------------------------------------------- reading --

export interface Item {
  type: string
  bytes: Bytes
}

export function items(b: Bytes): Item[] {
  const ilst = locate(b)?.ilst
  if (!ilst) return []
  return childrenOf(b, ilst).map((atom) => ({ type: atom.type, bytes: b.slice(atom.start, atomEnd(atom)) }))
}

/** A "----:com.apple.iTunes:iTunSMPB" item: the encoder's delay, padding and length. */
export function isGaplessNote(item: Item): boolean {
  if (item.type !== '----') return false
  const b = item.bytes
  return atoms(b, 8, b.length).some(
    (child) => child.type === 'name' && child.size >= 12 && fromUtf8(b.subarray(contentStart(child) + 4, atomEnd(child))) === 'iTunSMPB',
  )
}

/** The first "data" atom of an item: its type code and value. */
export function itemData(item: Item): { type: number; value: Bytes } | null {
  const b = item.bytes
  for (const child of atoms(b, 8, b.length)) {
    if (child.type === 'data' && child.size >= 16) {
      return { type: be(b, contentStart(child), 4) & 0xffffff, value: b.slice(contentStart(child) + 8, atomEnd(child)) }
    }
  }
  return null
}

const NAMES: Record<TagField, string> = {
  title: '©nam',
  artist: '©ART',
  album: '©alb',
  albumArtist: 'aART',
  year: '©day',
  genre: '©gen',
  lyrics: '©lyr',
  track: 'trkn',
  disc: 'disk',
}

export function mp4Values(b: Bytes): TagValues {
  const values = emptyValues()
  for (const item of items(b)) {
    const data = itemData(item)
    if (!data) continue
    const { value } = data
    const text = fromUtf8(value)
    switch (item.type) {
      case '©nam':
        offer(values, 'title', text)
        break
      case '©ART':
        offer(values, 'artist', text)
        break
      case '©alb':
        offer(values, 'album', text)
        break
      case 'aART':
        offer(values, 'albumArtist', text)
        break
      case '©day':
        offer(values, 'year', text)
        break
      case '©gen':
        offer(values, 'genre', text)
        break
      case '©lyr':
        offer(values, 'lyrics', text)
        break
      case 'gnre':
        if (value.length >= 2) {
          const index = be(value, 0, 2) - 1
          if (index >= 0 && index < GENRES.length) offer(values, 'genre', GENRES[index])
        }
        break
      case 'trkn':
      case 'disk':
        if (value.length >= 4) {
          const number = be(value, 2, 2)
          if (number > 0) offer(values, item.type === 'trkn' ? 'track' : 'disc', String(number))
        }
        break
      case 'covr':
        if (!values.cover && value.length) values.cover = coverArt(value)
        break
    }
  }
  return values
}

// ---------------------------------------------------------------- writing --

export const textItem = (type: string, text: string) => atomBytes(type, atomBytes('data', beBytes(1, 4), beBytes(0, 4), utf8(text)))

export function numberItem(type: string, number: number, total: number): Bytes {
  const value = concat([[0, 0], beBytes(number, 2), beBytes(total, 2), type === 'trkn' ? [0, 0] : []])
  return atomBytes(type, atomBytes('data', beBytes(0, 4), beBytes(0, 4), value))
}

const coverItem = (art: CoverArt) => atomBytes('covr', atomBytes('data', beBytes(isPNG(art) ? 14 : 13, 4), beBytes(0, 4), art.data))

export function appliedItems(changes: TagChanges, original: Item[]): Item[] {
  let list = [...original]
  for (const [field, value] of changedFields(changes)) {
    const name = NAMES[field]
    const old = list.find((item) => item.type === name)
    const position = list.findIndex((item) => item.type === name)
    list = list.filter((item) => !(item.type === name || (field === 'genre' && item.type === 'gnre')))
    if (!value) continue
    let fresh: Item
    if (field === 'track' || field === 'disc') {
      const oldValue = old ? itemData(old)?.value ?? new Uint8Array(0) : new Uint8Array(0)
      const oldTotal = oldValue.length >= 6 ? be(oldValue, 4, 2) : 0
      const [number, total] = numberAndTotal(value)
      if (number === null) continue
      fresh = { type: name, bytes: numberItem(name, number, total ?? oldTotal) }
    } else {
      fresh = { type: name, bytes: textItem(name, value) }
    }
    if (position >= 0 && position <= list.length) list.splice(position, 0, fresh)
    else list.push(fresh)
  }
  const cover = changes.cover
  if (cover.kind === 'remove') list = list.filter((item) => item.type !== 'covr')
  if (cover.kind === 'set') {
    list = list.filter((item) => item.type !== 'covr')
    list.push({ type: 'covr', bytes: coverItem(cover.art) })
  }
  return list
}

/**
 * `b` with `changes` in its item list. `itemsFrom`, when given, is where the
 * items come from (the original of a cut file). After a cut, the old
 * gapless note (iTunSMPB) would give the old length, so it is dropped.
 */
export function applyMP4Tags(changes: TagChanges, b: Bytes, options: { itemsFrom?: Bytes; afterCut?: boolean } = {}): Bytes {
  const found = isMP4(b) ? locate(b) : null
  if (!found) throw damaged()
  const top = atoms(b, 0, b.length)
  if (top.some((atom) => atom.type === 'moof')) throw new EditError(t("Kultr can't change the tags of a fragmented MP4 file."))
  let startItems = options.itemsFrom ? items(options.itemsFrom) : items(b)
  if (options.afterCut) {
    startItems = startItems.filter((item) => !isGaplessNote(item))
    if (options.itemsFrom) startItems.push(...items(b).filter(isGaplessNote))
  }
  const newItems = appliedItems(changes, startItems)
  const ilst = atomBytes('ilst', ...newItems.map((item) => item.bytes))

  // meta: keep its other children (the handler), with the new list.
  const metaParts = new ByteBuilder()
  let metaIsFull = true
  let hasHandler = false
  if (found.meta) {
    const childrenStart = metaChildrenStart(b, found.meta)
    metaIsFull = childrenStart !== contentStart(found.meta)
    for (const child of atoms(b, childrenStart, atomEnd(found.meta))) {
      if (child.type === 'ilst' || child.type === 'free') continue
      if (child.type === 'hdlr') hasHandler = true
      metaParts.push(b.subarray(child.start, atomEnd(child)))
    }
  }
  const handler = hasHandler
    ? new Uint8Array(0)
    : atomBytes('hdlr', beBytes(0, 4), beBytes(0, 4), fourCCBytes('mdir'), fourCCBytes('appl'), new Uint8Array(9))
  const meta = atomBytes('meta', metaIsFull ? beBytes(0, 4) : [], handler, metaParts.bytes(), ilst)

  const udtaParts = new ByteBuilder()
  let metaPlaced = false
  if (found.udta) {
    for (const child of childrenOf(b, found.udta)) {
      if (child.type === 'meta') {
        if (!metaPlaced) udtaParts.push(meta)
        metaPlaced = true
      } else {
        udtaParts.push(b.subarray(child.start, atomEnd(child)))
      }
    }
  }
  if (!metaPlaced) udtaParts.push(meta)
  const udta = atomBytes('udta', udtaParts.bytes())

  const moovParts = new ByteBuilder()
  let udtaPlaced = false
  for (const child of childrenOf(b, found.moov)) {
    if (child.type === 'udta') {
      if (!udtaPlaced) moovParts.push(udta)
      udtaPlaced = true
    } else {
      moovParts.push(b.subarray(child.start, atomEnd(child)))
    }
  }
  if (!udtaPlaced) moovParts.push(udta)
  const moov = atomBytes('moov', moovParts.bytes())

  const delta = moov.length - found.moov.size
  const mediaAfter = top.some((atom) => atom.type === 'mdat' && atom.start > found.moov.start)
  if (delta !== 0 && mediaAfter) shiftChunkOffsets(moov, delta)
  return concat([b.subarray(0, found.moov.start), moov, b.subarray(atomEnd(found.moov))])
}

/** Adds `delta` to every chunk offset (stco, co64) in a moov atom. */
export function shiftChunkOffsets(moov: Bytes, delta: number): void {
  const containers = ['moov', 'trak', 'mdia', 'minf', 'stbl']
  const walk = (from: number, to: number) => {
    for (const child of atoms(moov, from, to)) {
      if (containers.includes(child.type)) {
        walk(contentStart(child), atomEnd(child))
      } else if (child.type === 'stco' || child.type === 'co64') {
        const width = child.type === 'co64' ? 8 : 4
        const count = be(moov, contentStart(child) + 4, 4)
        let i = contentStart(child) + 8
        for (let n = 0; n < count && i + width <= atomEnd(child); n++, i += width) {
          moov.set(beBytes(be(moov, i, width) + delta, width), i)
        }
      }
    }
  }
  walk(8, moov.length)
}
