import { ByteBuilder, EditError, be, beBytes, concat, damaged, fourCC, fourCCBytes, nothingLeft, unsupported, type Bytes } from './bytes'
import { atomBytes, atomEnd, atoms, childOf, childrenOf, contentStart, isMP4, type Atom } from './mp4Tags'
import type { Span } from './plan'
import { t } from '@/i18n'

/**
 * Cuts the sound of an M4A by copying the packets it keeps into a new file,
 * without decoding or encoding anything. Joins fall on packet edges (1024
 * samples for AAC, about 23 ms; 4096 for Apple Lossless); the start of the
 * first kept part is exact, through the edit list, with one packet before it
 * to warm the decoder up. The new file has its movie box first and one sound
 * track. A port of Kultr for iOS's MP4Audio.swift.
 */
export interface Sample {
  offset: number
  size: number
  time: number
  duration: number
}

export interface Track {
  trak: Atom
  timescale: number
  samples: Sample[]
  /** Where playback starts in the media (the encoder's start-up samples), from the edit list. */
  mediaStart: number
  /** How much plays, in media units, from the edit list; null without one. */
  presented: number | null
  sampleDescription: number
}

const mediaDuration = (track: Track) => {
  const last = track.samples[track.samples.length - 1]
  return last ? last.time + last.duration : 0
}

function path(b: Bytes, from: Atom, types: string[]): Atom | undefined {
  let current: Atom | undefined = from
  for (const type of types) current = current ? childOf(b, current, type) : undefined
  return current
}

/** mvhd and mdhd: the timescale, by version. */
const timescaleOf = (b: Bytes, header: Atom) => be(b, contentStart(header) + (b[contentStart(header)] === 1 ? 20 : 12), 4)

function isSound(b: Bytes, trak: Atom): boolean {
  const hdlr = path(b, trak, ['mdia', 'hdlr'])
  return hdlr ? fourCC(b, contentStart(hdlr) + 8) === 'soun' : false
}

// ---------------------------------------------------------------- reading --

/** The first sound track and every one of its packets. */
export function soundTrack(b: Bytes): { moov: Atom; track: Track } {
  const top = atoms(b, 0, b.length)
  if (top.some((atom) => atom.type === 'moof')) throw new EditError(t("Kultr can't cut a fragmented MP4 file."))
  const moov = isMP4(b) ? top.find((atom) => atom.type === 'moov') : undefined
  if (!moov) throw damaged()
  const trak = childrenOf(b, moov).find((atom) => atom.type === 'trak' && isSound(b, atom))
  if (!trak) throw unsupported()
  const mdhd = path(b, trak, ['mdia', 'mdhd'])
  const stbl = path(b, trak, ['mdia', 'minf', 'stbl'])
  if (!mdhd || !stbl) throw damaged()
  const scale = timescaleOf(b, mdhd)
  if (scale <= 0) throw damaged()

  // Sizes.
  const stsz = childOf(b, stbl, 'stsz')
  if (!stsz) throw new EditError(t("Kultr can't cut this M4A (compact sample sizes)."))
  const uniform = be(b, contentStart(stsz) + 4, 4)
  const count = be(b, contentStart(stsz) + 8, 4)
  if (count <= 0 || (uniform === 0 && contentStart(stsz) + 12 + count * 4 > atomEnd(stsz))) throw damaged()
  const sizes = new Array<number>(count)
  for (let k = 0; k < count; k++) sizes[k] = uniform !== 0 ? uniform : be(b, contentStart(stsz) + 12 + k * 4, 4)

  // Chunk offsets.
  let chunks: number[]
  const stco = childOf(b, stbl, 'stco')
  const co64 = childOf(b, stbl, 'co64')
  if (stco) {
    const n = be(b, contentStart(stco) + 4, 4)
    if (contentStart(stco) + 8 + n * 4 > atomEnd(stco)) throw damaged()
    chunks = Array.from({ length: n }, (_, k) => be(b, contentStart(stco) + 8 + k * 4, 4))
  } else if (co64) {
    const n = be(b, contentStart(co64) + 4, 4)
    if (contentStart(co64) + 8 + n * 8 > atomEnd(co64)) throw damaged()
    chunks = Array.from({ length: n }, (_, k) => be(b, contentStart(co64) + 8 + k * 8, 8))
  } else {
    throw damaged()
  }

  // Samples per chunk.
  const stsc = childOf(b, stbl, 'stsc')
  if (!stsc) throw damaged()
  const entryCount = be(b, contentStart(stsc) + 4, 4)
  if (entryCount <= 0 || contentStart(stsc) + 8 + entryCount * 12 > atomEnd(stsc)) throw damaged()
  const entries = Array.from({ length: entryCount }, (_, k) => {
    const at = contentStart(stsc) + 8 + k * 12
    return { first: be(b, at, 4), perChunk: be(b, at + 4, 4), description: be(b, at + 8, 4) }
  })
  const offsets: number[] = []
  let entry = 0
  chunks.forEach((start, index) => {
    while (entry + 1 < entries.length && entries[entry + 1].first <= index + 1) entry++
    let position = start
    for (let k = 0; k < entries[entry].perChunk && offsets.length < count; k++) {
      offsets.push(position)
      position += sizes[offsets.length - 1]
    }
  })
  if (offsets.length !== count) throw damaged()
  offsets.forEach((offset, k) => {
    if (offset < 0 || offset + sizes[k] > b.length) throw damaged()
  })

  // Durations.
  const stts = childOf(b, stbl, 'stts')
  if (!stts) throw damaged()
  const runs = be(b, contentStart(stts) + 4, 4)
  if (contentStart(stts) + 8 + runs * 8 > atomEnd(stts)) throw damaged()
  const samples: Sample[] = []
  let time = 0
  for (let run = 0; run < runs; run++) {
    const at = contentStart(stts) + 8 + run * 8
    const n = be(b, at, 4)
    const delta = be(b, at + 4, 4)
    for (let k = 0; k < n && samples.length < count; k++) {
      const index = samples.length
      samples.push({ offset: offsets[index], size: sizes[index], time, duration: delta })
      time += delta
    }
  }
  if (samples.length !== count) throw damaged()

  // The edit list: the first edit that plays something.
  let mediaStart = 0
  let presented: number | null = null
  const elst = path(b, trak, ['edts', 'elst'])
  if (elst) {
    const wide = b[contentStart(elst)] === 1
    const width = wide ? 8 : 4
    const n = be(b, contentStart(elst) + 4, 4)
    let at = contentStart(elst) + 8
    const mvhd = childOf(b, moov, 'mvhd')
    const movieScale = mvhd ? timescaleOf(b, mvhd) : scale
    for (let k = 0; k < n && at + width * 2 + 4 <= atomEnd(elst); k++) {
      const segment = be(b, at, width)
      let start = be(b, at + width, width)
      if ((!wide && start === 0xffffffff) || (wide && b[at + width] === 0xff)) start = -1
      at += width * 2 + 4
      if (start >= 0) {
        mediaStart = start
        if (segment > 0 && movieScale > 0) presented = Math.floor((segment * scale) / movieScale)
        break
      }
    }
  }
  return {
    moov,
    track: { trak, timescale: scale, samples, mediaStart, presented, sampleDescription: Math.max(1, entries[0].description) },
  }
}

/** How long the track plays, in milliseconds. */
export function mp4DurationMs(b: Bytes): number {
  try {
    const { track } = soundTrack(b)
    const total = mediaDuration(track)
    const played = track.presented ?? total - track.mediaStart
    return Math.round((Math.min(played, total - track.mediaStart) * 1000) / track.timescale)
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------- cutting --

/** Which packets to keep for `kept` (in milliseconds of what plays), and where playback starts and stops. */
export function planCut(track: Track, kept: Span[]): { indices: number[]; mediaStart: number; presented: number } {
  const samples = track.samples
  const scale = track.timescale
  const total = mediaDuration(track)
  const playedEnd = Math.min(total, track.mediaStart + (track.presented ?? total - track.mediaStart))
  const ranges = kept
    .map(([from, to]): Span => [
      track.mediaStart + Math.floor((from * scale) / 1000),
      Math.min(playedEnd, track.mediaStart + Math.floor((to * scale) / 1000)),
    ])
    .filter(([from, to]) => to > from)
  const first = ranges[0]
  const last = ranges[ranges.length - 1]
  if (!first || !last) throw nothingLeft()

  const containing = (time: number) => {
    let low = 0
    let high = samples.length - 1
    while (low < high) {
      const mid = Math.floor((low + high + 1) / 2)
      if (samples[mid].time <= time) low = mid
      else high = mid - 1
    }
    return low
  }

  const keep = new Array<boolean>(samples.length).fill(false)
  // The first part: exact, with one packet before it for the decoder.
  let firstIndex: number
  let mediaStart: number
  if (first[0] <= track.mediaStart) {
    firstIndex = 0
    mediaStart = track.mediaStart
  } else {
    firstIndex = Math.max(0, containing(first[0]) - 1)
    mediaStart = first[0] - samples[firstIndex].time
  }
  ranges.forEach(([from, to], n) => {
    const reachesEnd = n === ranges.length - 1 && to >= playedEnd
    for (let k = 0; k < samples.length; k++) {
      const mid = samples[k].time + samples[k].duration / 2
      const inside = n === 0 ? k >= firstIndex && mid < to : mid >= from && mid < to
      if (inside || (reachesEnd && mid >= from)) keep[k] = true
    }
  })
  const indices: number[] = []
  keep.forEach((on, k) => on && indices.push(k))
  if (!indices.length) throw nothingLeft()
  const keptDuration = indices.reduce((sum, k) => sum + samples[k].duration, 0)
  const trailing = last[1] >= playedEnd ? total - playedEnd : 0
  mediaStart = Math.max(0, Math.min(mediaStart, keptDuration - 1))
  const presented = Math.max(1, keptDuration - mediaStart - trailing)
  return { indices, mediaStart, presented }
}

export function cutMP4(b: Bytes, kept: Span[]): Bytes {
  const { moov, track } = soundTrack(b)
  const { indices, mediaStart, presented } = planCut(track, kept)
  const samples = indices.map((k) => track.samples[k])
  const mvhd = childOf(b, moov, 'mvhd')
  const movieScale = mvhd ? timescaleOf(b, mvhd) : track.timescale
  const moviePresented = Math.floor((presented * movieScale) / track.timescale)
  const newMediaDuration = samples.reduce((sum, sample) => sum + sample.duration, 0)
  const dataSize = samples.reduce((sum, sample) => sum + sample.size, 0)
  const ftyp = atoms(b, 0, b.length).find((atom) => atom.type === 'ftyp')
  if (!ftyp) throw damaged()

  // Chunks of up to 32 packets; offsets relative to the start of the new mdat's data.
  const perChunk = 32
  const chunkStarts: number[] = []
  let position = 0
  samples.forEach((sample, k) => {
    if (k % perChunk === 0) chunkStarts.push(position)
    position += sample.size
  })
  const wide = b.length > 0xffffffff - 1024

  const stbl = (base: number): Bytes => {
    const original = path(b, track.trak, ['mdia', 'minf', 'stbl'])
    const stsd = original ? childOf(b, original, 'stsd') : undefined
    if (!stsd) return new Uint8Array(0)
    const runs: [number, number][] = []
    for (const sample of samples) {
      const lastRun = runs[runs.length - 1]
      if (lastRun && lastRun[1] === sample.duration) lastRun[0]++
      else runs.push([1, sample.duration])
    }
    const stts = atomBytes('stts', beBytes(0, 4), beBytes(runs.length, 4), ...runs.map(([n, d]) => concat([beBytes(n, 4), beBytes(d, 4)])))
    const stscEntries: Bytes[] = [concat([beBytes(1, 4), beBytes(Math.min(perChunk, samples.length), 4), beBytes(track.sampleDescription, 4)])]
    const remainder = samples.length % perChunk
    if (remainder !== 0 && samples.length > perChunk) {
      stscEntries.push(concat([beBytes(chunkStarts.length, 4), beBytes(remainder, 4), beBytes(track.sampleDescription, 4)]))
    }
    const stsc = atomBytes('stsc', beBytes(0, 4), beBytes(stscEntries.length, 4), ...stscEntries)
    const sizes = samples.map((sample) => sample.size)
    const same = sizes.every((size) => size === sizes[0])
    const sizeTable = new Uint8Array(same ? 0 : sizes.length * 4)
    if (!same) sizes.forEach((size, k) => sizeTable.set(beBytes(size, 4), k * 4))
    const stsz = atomBytes('stsz', beBytes(0, 4), beBytes(same ? sizes[0] : 0, 4), beBytes(sizes.length, 4), sizeTable)
    const width = wide ? 8 : 4
    const offsetTable = new Uint8Array(chunkStarts.length * width)
    chunkStarts.forEach((start, k) => offsetTable.set(beBytes(base + start, width), k * width))
    const offsets = atomBytes(wide ? 'co64' : 'stco', beBytes(0, 4), beBytes(chunkStarts.length, 4), offsetTable)
    return atomBytes('stbl', b.subarray(stsd.start, atomEnd(stsd)), stts, stsc, stsz, offsets)
  }

  const newMoov = (base: number): Bytes => {
    const trak = track.trak
    const trakParts = new ByteBuilder()
    let placedEdit = false
    const edit = atomBytes(
      'edts',
      atomBytes('elst', beBytes(0x01000000, 4), beBytes(1, 4), beBytes(moviePresented, 8), beBytes(mediaStart, 8), beBytes(0x00010000, 4)),
    )
    for (const item of childrenOf(b, trak)) {
      switch (item.type) {
        case 'tkhd':
          trakParts.push(withDuration(b, item, moviePresented, 20, 28), edit)
          placedEdit = true
          break
        case 'edts':
        case 'tref':
          break
        case 'mdia': {
          const mdia = new ByteBuilder()
          for (const part of childrenOf(b, item)) {
            if (part.type === 'mdhd') mdia.push(withDuration(b, part, newMediaDuration, 16, 24))
            else if (part.type === 'minf') {
              const minf = new ByteBuilder()
              for (const piece of childrenOf(b, part)) {
                minf.push(piece.type === 'stbl' ? stbl(base) : b.subarray(piece.start, atomEnd(piece)))
              }
              mdia.push(atomBytes('minf', minf.bytes()))
            } else mdia.push(b.subarray(part.start, atomEnd(part)))
          }
          trakParts.push(atomBytes('mdia', mdia.bytes()))
          break
        }
        default:
          trakParts.push(b.subarray(item.start, atomEnd(item)))
      }
    }
    const trakBytes = placedEdit ? trakParts.bytes() : concat([edit, trakParts.bytes()])
    const moovParts = new ByteBuilder()
    for (const item of childrenOf(b, moov)) {
      if (item.type === 'mvhd') moovParts.push(withDuration(b, item, moviePresented, 16, 24))
      else if (item.type === 'trak') {
        if (item.start === trak.start) moovParts.push(atomBytes('trak', trakBytes))
      } else moovParts.push(b.subarray(item.start, atomEnd(item)))
    }
    return atomBytes('moov', moovParts.bytes())
  }

  const head = b.subarray(ftyp.start, atomEnd(ftyp))
  const mdatHeader = dataSize + 8 > 0xffffffff ? 16 : 8
  const sized = newMoov(0).length
  const moovBytes = newMoov(head.length + sized + mdatHeader)
  const out = new ByteBuilder()
  out.push(head, moovBytes)
  if (mdatHeader === 16) out.push(beBytes(1, 4), fourCCBytes('mdat'), beBytes(dataSize + 16, 8))
  else out.push(beBytes(dataSize + 8, 4), fourCCBytes('mdat'))
  for (const sample of samples) out.push(b.subarray(sample.offset, sample.offset + sample.size))
  return out.bytes()
}

/** A copy of a version-0 or version-1 header atom with a new duration. */
function withDuration(b: Bytes, atom: Atom, duration: number, v0: number, v1: number): Bytes {
  const bytes = b.slice(atom.start, atomEnd(atom))
  const wide = b[contentStart(atom)] === 1
  const at = atom.headerSize + (wide ? v1 : v0)
  const width = wide ? 8 : 4
  if (at + width > bytes.length) return bytes
  bytes.set(beBytes(wide ? duration : Math.min(duration, 0xffffffff), width), at)
  return bytes
}
