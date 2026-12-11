import { be, beBytes, concat, fourCCBytes, le, leBytes, syncsafeBytes, utf8, type Bytes } from '@/edit/bytes'
import { addCut, isRemoved, kept, newPlan, playable, resultMs, resultPosition, setEnd, setStart, changesAudio } from '@/edit/plan'
import { ID3Tag } from '@/edit/id3'
import { audioBounds, cutMP3, headerKind, mainDataBegin, mp3Crc16, mp3DurationMs, mp3Frames } from '@/edit/mp3Audio'
import { FLACMetadata, renderComments, renderPicture } from '@/edit/flacTags'
import { codedNumber, crc16, cutFlac, flacFrames, frameHeader, streamInfo } from '@/edit/flacAudio'
import { applyMP4Tags, atomBytes, atoms, atomEnd, contentStart, isGaplessNote, itemData, items, mp4Codec, mp4Values, numberItem, textItem } from '@/edit/mp4Tags'
import { cutMP4, soundTrack } from '@/edit/mp4Audio'
import { cutPCM, infoEntries, pcmLayout } from '@/edit/pcmAudio'
import { applyTags, detectFormat, openFile, renderEdit, valuesOf } from '@/edit/fileEditor'
import { changesBetween, coverArt, coverSize, emptyValues, noChanges, numberKeepingTotal, type TagChanges } from '@/edit/tags'
import { learnPrefix, pathCandidates, siblingPath } from '@/edit/serverPaths'
import { bytesSource, readTags } from '@/local/tags'

// Kultr for iOS's EditTests and MP4CutTests, ported, plus the FLAC frame
// cutter only the desktop has.

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else {
    failures++
    console.log(`  FAIL  ${name} ${detail}`)
  }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const same = (a: Bytes, b: Bytes | number[]) => a.length === b.length && a.every((value, k) => value === b[k])
const throws = (run: () => unknown) => {
  try {
    run()
    return false
  } catch {
    return true
  }
}
const bytes = (...parts: (Bytes | number[])[]) => concat(parts)
const filled = (count: number, value: number) => new Uint8Array(count).fill(value)

// ------------------------------------------------------------------ plan --

{
  let plan = newPlan(10_000)
  assert('plan: untouched changes no audio', !changesAudio(plan))
  plan = setEnd(setStart(plan, 1_000), 9_000)
  plan = { ...plan, cuts: [{ id: 'a', from: 4_000, to: 5_000 }, { id: 'b', from: 4_500, to: 6_000 }] }
  assert('plan: kept pieces', eq(kept(plan), [[1_000, 4_000], [6_000, 9_000]]), JSON.stringify(kept(plan)))
  assert('plan: result length', resultMs(plan) === 6_000)
  assert('plan: changes audio', changesAudio(plan))
  assert('plan: removed before start', isRemoved(plan, 500))
  assert('plan: removed in a cut', isRemoved(plan, 5_000))
  assert('plan: kept after the cut', !isRemoved(plan, 7_000))
  assert('plan: playable skips a cut', playable(plan, 4_200) === 6_000)
  assert('plan: playable from the start', playable(plan, 0) === 1_000)
  assert('plan: nothing after the end', playable(plan, 9_500) === null)
  assert('plan: position in the edit', resultPosition(plan, 7_000) === 4_000)

  let short = newPlan(5_000)
  short = setStart(short, 4_800)
  assert('plan: start leaves a second', short.start === 4_000)
  short = setEnd(short, 100)
  assert('plan: end leaves a second', short.end === 5_000)
  const [withCut, id] = addCut(short, 4_900, 2_000)
  assert('plan: cut added inside', withCut.cuts.some((cut) => cut.id === id) && withCut.cuts[0].from >= withCut.start)
}

// -------------------------------------------------------------- helpers --

const id3Frame = (id: string, data: Bytes | number[]) => bytes(utf8(id), beBytes(data.length, 4), [0, 0], data)
const id3v23 = (frames: Bytes[]) => {
  const body = bytes(...frames, filled(16, 0))
  return bytes(utf8('ID3'), [3, 0, 0], syncsafeBytes(body.length), body)
}
const jpeg = bytes([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03, 0x01, 0x22, 0x00], filled(40, 7))

/** MPEG-1 Layer III, 128 kbps, 44.1 kHz, stereo: 417-byte frames of 1152 samples. */
function mp3Frame(mainDataBeginValue: number, fill: number): Bytes {
  const frame = filled(417, fill)
  frame.set([0xff, 0xfb, 0x90, 0x00], 0)
  frame.fill(0x11, 4, 36)
  frame[4] = (mainDataBeginValue >> 1) & 0xff
  frame[5] = ((mainDataBeginValue & 1) << 7) | 0x11
  return frame
}
function infoFrame(): Bytes {
  const frame = filled(417, 0)
  frame.set([0xff, 0xfb, 0x90, 0x00], 0)
  frame.set(utf8('Info'), 36)
  return frame
}
function mp3(count: number, tag: Bytes): Bytes {
  const frames = [infoFrame()]
  for (let index = 0; index < count; index++) frames.push(mp3Frame(index === 0 ? 0 : 100, (index % 200) + 1))
  return bytes(tag, ...frames)
}

// ------------------------------------------------------------------- ID3 --

{
  const tag = id3v23([
    id3Frame('TIT2', bytes([0], utf8('Old title'))),
    id3Frame('TRCK', bytes([0], utf8('3/12'))),
    id3Frame('TXXX', bytes([0], utf8('KEEP'), [0], utf8('me'))),
    id3Frame('APIC', bytes([0], utf8('image/jpeg'), [0, 3, 0], jpeg)),
  ])
  const file = mp3(40, tag)
  const before = valuesOf(file, 'mp3')
  assert('id3: reads the title', before.fields.title === 'Old title')
  assert('id3: track without total', before.fields.track === '3')
  assert('id3: reads the cover', Boolean(before.cover && same(before.cover.data, jpeg)))
  const after = { fields: { ...before.fields, title: 'Nová píseň', track: '5', year: '2021', lyrics: 'Line one\nLine two' }, cover: before.cover }
  const changes = changesBetween(before, after)
  assert('id3: only what changed', eq(Object.keys(changes.fields).sort(), ['lyrics', 'title', 'track', 'year']))
  const written = applyTags(changes, file, 'mp3')
  const parsed = ID3Tag.parse(written)!
  assert('id3: keeps version 2.3', parsed.tag.version === 3)
  assert('id3: keeps the total', parsed.tag.rawText('TRCK') === '5/12')
  assert('id3: year as TYER', parsed.tag.rawText('TYER') === '2021')
  assert('id3: other frames stay', parsed.tag.framesOf('TXXX').length === 1)
  const values = parsed.tag.values()
  assert('id3: new title (UTF-16)', values.fields.title === 'Nová píseň')
  assert('id3: lyrics with lines', values.fields.lyrics === 'Line one\nLine two')
  assert('id3: cover kept', Boolean(values.cover && same(values.cover.data, jpeg)))
  assert('id3: audio untouched', same(written.subarray(parsed.length), file.subarray(tag.length)))
}

{
  const file = mp3(10, new Uint8Array(0))
  const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], utf8('IHDR'), beBytes(300, 4), beBytes(200, 4), [8, 6, 0, 0, 0])
  const art = coverArt(png)
  assert('cover: PNG sniffed', art.mimeType === 'image/png')
  assert('cover: PNG size', eq(coverSize(art), { width: 300, height: 200 }))
  assert('cover: JPEG size', eq(coverSize(coverArt(jpeg)), { width: 64, height: 32 }))
  const withCover = applyTags({ fields: {}, cover: { kind: 'set', art } }, file, 'mp3')
  assert('id3: cover set', Boolean(valuesOf(withCover, 'mp3').cover && same(valuesOf(withCover, 'mp3').cover!.data, png)))
  assert('id3: new tag is 2.4', ID3Tag.parse(withCover)?.tag.version === 4)
  const without = applyTags({ fields: {}, cover: { kind: 'remove' } }, withCover, 'mp3')
  assert('id3: cover removed', valuesOf(without, 'mp3').cover === null)
}

// ------------------------------------------------------------------- MP3 --

{
  const tag = id3v23([id3Frame('TIT2', bytes([0], utf8('Song')))])
  const file = bytes(mp3(200, tag), utf8('TAG'), filled(125, 0))
  assert('mp3: duration from frames', mp3DurationMs(file) === Math.floor((200 * 1152 * 1000) / 44100), String(mp3DurationMs(file)))
  const cut = cutMP3(file, [[0, 1_000], [2_000, 3_000]])
  const [start, end] = audioBounds(cut)
  assert('mp3: tag kept in front', start === tag.length)
  assert('mp3: ID3v1 kept at the end', cut.length - end === 128)
  const frames = mp3Frames(cut, start, end)
  assert('mp3: header frame stays', headerKind(cut, frames[0]) === 'Info')
  const audioFrames = frames.length - 1
  assert('mp3: about 38 frames a second', audioFrames === 76, String(audioFrames))
  assert('mp3: header counts frames', be(cut, frames[0].offset + 36 + 8, 4) === audioFrames)
  assert('mp3: header counts bytes', be(cut, frames[0].offset + 36 + 12, 4) === end - start)
  assert('mp3: new duration', Math.abs(mp3DurationMs(cut) - 2_000) <= 30, String(mp3DurationMs(cut)))
  const afterCut = frames[1 + 38]
  assert('mp3: borrowing frame silenced', mainDataBegin(cut.subarray(afterCut.offset, afterCut.offset + afterCut.length), afterCut) === 0)
  const next = frames[1 + 39]
  assert('mp3: next frame intact', mainDataBegin(cut.subarray(next.offset, next.offset + next.length), next) === 100)
  const second = frames[2]
  assert('mp3: frames before the cut unchanged', same(cut.subarray(second.offset, second.offset + 417), mp3Frame(100, 2)))
  assert('mp3: CRC differs', mp3Crc16(Uint8Array.of(1)) !== mp3Crc16(Uint8Array.of(2)))
}

// ------------------------------------------------------------- FLAC tags --

function streamInfoBlock(rate: number, channels: number, bits: number, samples: number, block = 4096): Bytes {
  const si = new Uint8Array(34)
  si.set(beBytes(block, 2), 0)
  si.set(beBytes(block, 2), 2)
  si[10] = (rate >> 12) & 0xff
  si[11] = (rate >> 4) & 0xff
  si[12] = ((rate & 0x0f) << 4) | ((channels - 1) << 1) | ((bits - 1) >> 4)
  si[13] = (((bits - 1) & 0x0f) << 4) | Math.floor(samples / 2 ** 32)
  si.set(beBytes(samples % 2 ** 32, 4), 14)
  si.fill(0xaa, 18, 34)
  return si
}

function flacFile(comments: string[], picture: boolean, audio: Bytes, info = streamInfoBlock(44100, 2, 16, 441_000)): Bytes {
  const blocks: [number, Bytes][] = [[0, info]]
  blocks.push([4, renderComments({ vendor: utf8('test'), entries: comments })])
  if (picture) blocks.push([6, renderPicture(coverArt(jpeg))])
  blocks.push([1, filled(10, 0)])
  const parts: Bytes[] = [utf8('fLaC')]
  blocks.forEach(([type, data], index) => parts.push(bytes([(index === blocks.length - 1 ? 0x80 : 0) | type], beBytes(data.length, 3), data)))
  return bytes(...parts, audio)
}

{
  const audio = Uint8Array.of(0xff, 0xf8, 0x69, 0x08, 1, 2, 3, 4, 5)
  const file = flacFile(['TITLE=Old', 'ARTIST=A', 'ARTIST=B', 'TRACKNUMBER=3', 'TRACKTOTAL=12', 'COMMENT=keep'], true, audio)
  const before = valuesOf(file, 'flac')
  assert('flac: artists joined', before.fields.artist === 'A; B')
  assert('flac: track', before.fields.track === '3')
  assert('flac: cover read', before.cover !== null)
  const after = { fields: { ...before.fields, title: 'New', artist: 'Solo', track: '4', lyrics: 'la la' }, cover: null }
  const written = applyTags(changesBetween(before, after), file, 'flac')
  const values = valuesOf(written, 'flac')
  assert('flac: title', values.fields.title === 'New')
  assert('flac: one artist', values.fields.artist === 'Solo')
  assert('flac: new track', values.fields.track === '4')
  assert('flac: lyrics', values.fields.lyrics === 'la la')
  assert('flac: cover removed', values.cover === null)
  const meta = FLACMetadata.parse(written)!
  assert('flac: other comments stay', meta.comments.entries.includes('COMMENT=keep') && meta.comments.entries.includes('TRACKTOTAL=12'))
  assert('flac: audio untouched', same(written.subarray(meta.audioOffset), audio))
}

// ----------------------------------------------------------- FLAC frames --

/**
 * A FLAC stream of `count` frames of `block` samples, stereo 16-bit, each
 * channel a constant: the frame's own number. Real enough for the cutter,
 * which only reads headers and checksums.
 */
function flacFrame(number: number, value: number, block: number, variable = false): Bytes {
  const sizeCode = block === 4096 ? 12 : 7
  const head = bytes([0xff, variable ? 0xf9 : 0xf8, (sizeCode << 4) | 9, 0x18], codedNumber(variable ? number * block : number), sizeCode === 7 ? beBytes(block - 1, 2) : [])
  const withCrc = bytes(head, [crc8Of(head)], [0x00], beBytes(value, 2), [0x00], beBytes(value, 2))
  const crc = crc16(withCrc)
  return bytes(withCrc, [crc >> 8, crc & 0xff])
}
function crc8Of(b: Bytes): number {
  let crc = 0
  for (const byte of b) {
    crc ^= byte
    for (let k = 0; k < 8; k++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff
  }
  return crc
}
/** The constant in each frame, read back. */
function flacValues(b: Bytes): number[] {
  const meta = FLACMetadata.parse(b)!
  return flacFrames(b, meta.audioOffset).map((frame) => be(b, frame.offset + frame.headerLength + 1, 2))
}

{
  // 44.1 kHz, 4096-sample frames (92.9 ms): 108 frames, about ten seconds.
  const count = 108
  const frames = Array.from({ length: count }, (_, n) => flacFrame(n, n, 4096))
  const file = flacFile(['TITLE=Frames'], false, bytes(...frames), streamInfoBlock(44100, 2, 16, count * 4096))
  const meta = FLACMetadata.parse(file)!
  const found = flacFrames(file, meta.audioOffset)
  assert('flac frames: all found', found.length === count, String(found.length))
  assert('flac frames: headers check out', found.every((frame) => frameHeader(file, frame.offset) !== null))
  assert('flac frames: coded numbers', eq(codedNumber(127), [127]) && eq(codedNumber(128), [0xc2, 0x80]) && eq(codedNumber(4096), [0xe1, 0x80, 0x80]))

  // Keep 0–1 s and 5–6 s: frames whose middle is inside.
  const kept: [number, number][] = [[0, 1_000], [5_000, 6_000]]
  const { meta: cutMeta, audio } = cutFlac(file, kept)
  cutMeta.apply(noChanges())
  const result = cutMeta.render(audio)
  const ms = (n: number) => ((n * 4096 + 2048) * 1000) / 44100
  const expected = Array.from({ length: count }, (_, n) => n).filter((n) => kept.some(([from, to]) => ms(n) >= from && ms(n) < to))
  assert('flac cut: the frames inside stay, in order', eq(flacValues(result), expected), JSON.stringify(flacValues(result)))
  const after = flacFrames(result, FLACMetadata.parse(result)!.audioOffset)
  assert('flac cut: numbered again from 0', after.every((frame, index) => frame.number === index))
  assert('flac cut: checksums valid', after.every((frame) => crc16(result, frame.offset, frame.offset + frame.length - 2) === be(result, frame.offset + frame.length - 2, 2)))
  const info = streamInfo(FLACMetadata.parse(result)!.streamInfo)!
  assert('flac cut: total samples', info.totalSamples === expected.length * 4096, String(info.totalSamples))
  assert('flac cut: checksum of the sound cleared', FLACMetadata.parse(result)!.streamInfo.subarray(18).every((byte) => byte === 0))
  assert('flac cut: tags kept', valuesOf(result, 'flac').fields.title === 'Frames')
  const seek = FLACMetadata.parse(result)!.blocks.find((block) => block.type === 3)
  assert('flac cut: seek table rebuilt', Boolean(seek && seek.data.length % 18 === 0 && be(seek.data, 0, 8) === 0))
  assert('flac cut: about two seconds', Math.abs(openFile(result, 'flac').durationMs - 2_000) < 100, String(openFile(result, 'flac').durationMs))
  assert('flac cut: nothing left throws', throws(() => cutFlac(file, [[20_000, 30_000]])))

  // Streams numbered by sample, with a 16-bit block size in the header.
  const variable = flacFile([], false, bytes(...Array.from({ length: 40 }, (_, n) => flacFrame(n, n, 1000, true))), streamInfoBlock(8000, 2, 16, 40_000, 1000))
  const varCut = cutFlac(variable, [[2_000, 3_000]])
  const varResult = varCut.meta.render(varCut.audio)
  const varFrames = flacFrames(varResult, FLACMetadata.parse(varResult)!.audioOffset)
  assert('flac cut by sample: frames 16–23', eq(flacValues(varResult), [16, 17, 18, 19, 20, 21, 22, 23]), JSON.stringify(flacValues(varResult)))
  assert('flac cut by sample: numbered by sample', varFrames.every((frame, index) => frame.number === index * 1000))
}

// -------------------------------------------------------------- MP4 tags --

function taggedMP4(withTags: boolean): { file: Bytes; markers: Bytes[] } {
  const ftyp = atomBytes('ftyp', utf8('M4A '), beBytes(0, 4), utf8('M4A mp42isom'))
  const stsd = atomBytes('stsd', beBytes(0, 4), beBytes(1, 4), atomBytes('mp4a', filled(28, 0)))
  const moov = (offsets: number[]) => {
    const stco = atomBytes('stco', beBytes(0, 4), beBytes(offsets.length, 4), ...offsets.map((o) => beBytes(o, 4)))
    const trak = atomBytes('trak', atomBytes('mdia', atomBytes('minf', atomBytes('stbl', stsd, stco))))
    const mvhd = atomBytes('mvhd', filled(100, 0))
    let udta: Bytes = new Uint8Array(0)
    if (withTags) {
      const ilst = atomBytes('ilst', textItem('©nam', 'Old'), numberItem('trkn', 2, 9))
      const hdlr = atomBytes('hdlr', beBytes(0, 4), beBytes(0, 4), utf8('mdir'), utf8('appl'), filled(9, 0))
      udta = atomBytes('udta', atomBytes('meta', beBytes(0, 4), hdlr, ilst))
    }
    return atomBytes('moov', mvhd, trak, udta)
  }
  const markers = [utf8('CHUNKONE'), utf8('CHUNKTWO')]
  const mdatContent = bytes(markers[0], filled(20, 9), markers[1])
  const mdatStart = ftyp.length + moov([0, 0]).length
  const offsets = [mdatStart + 8, mdatStart + 8 + markers[0].length + 20]
  return { file: bytes(ftyp, moov(offsets), atomBytes('mdat', mdatContent)), markers }
}
function chunkOffsets(b: Bytes): number[] {
  const result: number[] = []
  const walk = (from: number, to: number) => {
    for (const atom of atoms(b, from, to)) {
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(atom.type)) walk(contentStart(atom), atomEnd(atom))
      else if (atom.type === 'stco') for (let k = 0; k < be(b, contentStart(atom) + 4, 4); k++) result.push(be(b, contentStart(atom) + 8 + 4 * k, 4))
    }
  }
  walk(0, b.length)
  return result
}
const markersInPlace = (b: Bytes, markers: Bytes[]) => chunkOffsets(b).every((offset, k) => same(b.subarray(offset, offset + markers[k].length), markers[k]))

{
  const { file, markers } = taggedMP4(false)
  assert('mp4: codec', mp4Codec(file) === 'mp4a')
  assert('mp4: offsets point at the data', markersInPlace(file, markers))
  const changes: TagChanges = { fields: { title: 'Brand new title', track: '7/10' }, cover: { kind: 'set', art: coverArt(jpeg) } }
  const written = applyMP4Tags(changes, file)
  assert('mp4: grew', written.length > file.length)
  assert('mp4: offsets moved with it', markersInPlace(written, markers))
  const values = mp4Values(written)
  assert('mp4: title', values.fields.title === 'Brand new title')
  assert('mp4: track', values.fields.track === '7')
  assert('mp4: cover', Boolean(values.cover && same(values.cover.data, jpeg)))
}

{
  const { file, markers } = taggedMP4(true)
  assert('mp4: reads the old title', mp4Values(file).fields.title === 'Old')
  const written = applyMP4Tags({ fields: { title: '', track: '4' }, cover: { kind: 'keep' } }, file)
  assert('mp4: title removed', mp4Values(written).fields.title === undefined)
  const trkn = itemData(items(written).find((item) => item.type === 'trkn')!)!
  assert('mp4: track number and kept total', be(trkn.value, 2, 2) === 4 && be(trkn.value, 4, 2) === 9)
  assert('mp4: shrunk, offsets still right', markersInPlace(written, markers))
  const carried = applyMP4Tags(noChanges(), taggedMP4(false).file, { itemsFrom: file })
  assert('mp4: tags carried to another file', mp4Values(carried).fields.title === 'Old')
}

// --------------------------------------------------------------- MP4 cut --

/** 100 packets of 100 ms, each 10 bytes of its own number. */
function packetSong(edit?: { start: number; length: number }): Bytes {
  const count = 100
  const u32 = (v: number) => beBytes(v, 4)
  const ftyp = atomBytes('ftyp', fourCCBytes('M4A '), u32(0), fourCCBytes('isom'))
  const moov = (dataStart: number) => {
    const mvhd = atomBytes('mvhd', u32(0), u32(0), u32(0), u32(1000), u32(10_000), filled(80, 0))
    const tkhd = atomBytes('tkhd', u32(7), u32(0), u32(0), u32(1), u32(0), u32(10_000), filled(60, 0))
    const edts = edit ? atomBytes('edts', atomBytes('elst', u32(0), u32(1), u32(edit.length), u32(edit.start), u32(0x00010000))) : new Uint8Array(0)
    const mdhd = atomBytes('mdhd', u32(0), u32(0), u32(0), u32(1000), u32(10_000), u32(0))
    const hdlr = atomBytes('hdlr', u32(0), u32(0), fourCCBytes('soun'), filled(13, 0))
    const stsd = atomBytes('stsd', u32(0), u32(1), atomBytes('mp4a', filled(28, 0)))
    const stts = atomBytes('stts', u32(0), u32(1), u32(count), u32(100))
    const stsc = atomBytes('stsc', u32(0), u32(1), u32(1), u32(10), u32(1))
    const stsz = atomBytes('stsz', u32(0), u32(0), u32(count), ...Array.from({ length: count }, () => u32(10)))
    const stco = atomBytes('stco', u32(0), u32(10), ...Array.from({ length: 10 }, (_, k) => u32(dataStart + k * 100)))
    const minf = atomBytes('minf', atomBytes('smhd', u32(0), u32(0)), atomBytes('stbl', stsd, stts, stsc, stsz, stco))
    return atomBytes('moov', mvhd, atomBytes('trak', tkhd, edts, atomBytes('mdia', mdhd, hdlr, minf)))
  }
  const size = moov(0).length
  const data = bytes(...Array.from({ length: count }, (_, n) => filled(10, n)))
  return bytes(ftyp, moov(ftyp.length + size + 8), u32(data.length + 8), fourCCBytes('mdat'), data)
}
const packets = (b: Bytes) => soundTrack(b).track.samples.map((sample) => b[sample.offset])
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k)

{
  const song = packetSong()
  const track = soundTrack(song).track
  assert('mp4 cut: reads the sample table', track.samples.length === 100 && eq(packets(song), range(0, 100)))
  const cut = cutMP4(song, [[0, 2_000], [5_000, 6_000]])
  assert('mp4 cut: keeps the packets inside, in order', eq(packets(cut), [...range(0, 20), ...range(50, 60)]))
  const cutTrack = soundTrack(cut).track
  assert('mp4 cut: plays three seconds', cutTrack.mediaStart === 0 && cutTrack.presented === 3_000)
  assert('mp4 cut: movie box first', eq(atoms(cut, 0, cut.length).map((a) => a.type), ['ftyp', 'moov', 'mdat']))

  const later = cutMP4(song, [[2_550, 10_000]])
  assert('mp4 cut: one packet before the start', eq(packets(later), range(24, 100)))
  const laterTrack = soundTrack(later).track
  assert('mp4 cut: exact start through the edit list', laterTrack.mediaStart === 150 && laterTrack.presented === 7_450)

  const delayed = cutMP4(packetSong({ start: 200, length: 9_500 }), [[0, 1_000], [4_000, 9_500]])
  const delayedTrack = soundTrack(delayed).track
  assert('mp4 cut: encoder delay stays hidden', eq(packets(delayed), [...range(0, 12), ...range(42, 100)]))
  assert('mp4 cut: padding stays at the end', delayedTrack.mediaStart === 200 && delayedTrack.presented === 7_000 - 200 - 300)

  const tagged = applyMP4Tags({ fields: { title: 'Cut' }, cover: { kind: 'keep' } }, cutMP4(song, [[1_000, 3_000]]), { afterCut: true })
  assert('mp4 cut: tags after a cut', mp4Values(tagged).fields.title === 'Cut' && eq(packets(tagged), range(9, 30)))

  const u32 = (v: number) => beBytes(v, 4)
  const name = bytes(atomBytes('mean', u32(0), utf8('com.apple.iTunes')), atomBytes('name', u32(0), utf8('iTunSMPB')))
  const note = { type: '----', bytes: atomBytes('----', name, atomBytes('data', u32(1), u32(0), utf8(' 00000000 00000840'))) }
  assert('mp4: gapless note recognised', isGaplessNote(note) && !isGaplessNote({ type: '©nam', bytes: textItem('©nam', 'Kept') }))
  assert('mp4: full edit through renderEdit', eq(packets(renderEdit(song, 'm4a', [[0, 2_000]], noChanges())), range(0, 20)))
}

// -------------------------------------------------------------- WAV/AIFF --

function wav(seconds: number, rate: number, info: boolean): Bytes {
  const frames = seconds * rate
  const samples = new Uint8Array(frames * 4)
  for (let k = 0; k < frames; k++) {
    samples.set(leBytes(k & 0xffff, 2), k * 4)
    samples.set(leBytes(k & 0xffff, 2), k * 4 + 2)
  }
  const fmt = bytes(leBytes(1, 2), leBytes(2, 2), leBytes(rate, 4), leBytes(rate * 4, 4), leBytes(4, 2), leBytes(16, 2))
  const parts = [utf8('fmt '), leBytes(fmt.length, 4), fmt, utf8('data'), leBytes(samples.length, 4), samples]
  if (info) {
    const list = bytes(utf8('INFO'), utf8('INAM'), leBytes(4, 4), utf8('Old'), [0])
    parts.push(utf8('LIST'), leBytes(list.length, 4), list)
  }
  const chunks = bytes(...parts)
  return bytes(utf8('RIFF'), leBytes(chunks.length + 4, 4), utf8('WAVE'), chunks)
}

{
  const file = wav(2, 8_000, true)
  const cut = cutPCM(file, [[0, 500], [1_000, 1_500]])
  const data = pcmLayout(cut)!.chunks.find((chunk) => chunk.id === 'data')!.content
  assert('wav: a second of samples', data.length === 8_000 * 4)
  assert('wav: sample exact', le(data, 4_000 * 4, 2) === 8_000)
  assert('wav: RIFF size', le(cut, 4, 4) === cut.length - 8)
  assert('wav: INFO title', valuesOf(cut, 'wav').fields.title === 'Old')
  const tagged = applyTags({ fields: { title: 'New', artist: 'Someone' }, cover: { kind: 'keep' } }, cut, 'wav')
  assert('wav: new tags', valuesOf(tagged, 'wav').fields.title === 'New' && valuesOf(tagged, 'wav').fields.artist === 'Someone')
  const list = pcmLayout(tagged)!.chunks.find((chunk) => chunk.id === 'LIST')!
  assert('wav: INFO updated too', new TextDecoder().decode(infoEntries(list.content).find((e) => e.id === 'INAM')!.value.slice(0, -1)) === 'New')
  assert('wav: duration', openFile(tagged, 'wav').durationMs === 1_000)
}

{
  const rate = 8_000
  const exponent = 16383 + 12
  const rateBytes = bytes([exponent >> 8, exponent & 0xff], beBytes(8_000 * 2 ** 19, 4), beBytes(0, 4))
  const frames = 2 * rate
  const comm = bytes(beBytes(1, 2), beBytes(frames, 4), beBytes(16, 2), rateBytes)
  const samples = new Uint8Array(frames * 2)
  for (let k = 0; k < frames; k++) samples.set(beBytes(k & 0xffff, 2), k * 2)
  const ssnd = bytes(beBytes(0, 4), beBytes(0, 4), samples)
  const chunks = bytes(utf8('COMM'), beBytes(comm.length, 4), comm, utf8('SSND'), beBytes(ssnd.length, 4), ssnd)
  const file = bytes(utf8('FORM'), beBytes(chunks.length + 4, 4), utf8('AIFF'), chunks)
  assert('aiff: sample rate', pcmLayout(file)?.sampleRate === 8_000)
  const cut = cutPCM(file, [[250, 750]])
  const layout = pcmLayout(cut)!
  const newComm = layout.chunks.find((chunk) => chunk.id === 'COMM')!.content
  const newSsnd = layout.chunks.find((chunk) => chunk.id === 'SSND')!.content
  assert('aiff: frame count', be(newComm, 2, 4) === 4_000)
  assert('aiff: samples', newSsnd.length === 8 + 4_000 * 2 && be(newSsnd, 8, 2) === 2_000)
  const tagged = applyTags({ fields: { title: 'Aiff title' }, cover: { kind: 'keep' } }, cut, 'aiff')
  assert('aiff: tagged', valuesOf(tagged, 'aiff').fields.title === 'Aiff title' && detectFormat(tagged, 'aiff') === 'aiff')
}

// ------------------------------------------------------------ the rest --

{
  assert('detect: mp3', detectFormat(mp3(3, new Uint8Array(0)), 'bin') === 'mp3')
  assert('detect: flac', detectFormat(flacFile([], false, Uint8Array.of(1)), 'bin') === 'flac')
  assert('detect: mp4', detectFormat(taggedMP4(false).file, 'bin') === 'mp4')
  assert('detect: wav', detectFormat(wav(1, 8_000, false), 'bin') === 'wav')
  assert('detect: not Ogg', detectFormat(utf8('OggS-not-supported'), 'ogg') === null)

  const old = { ...emptyValues(), fields: { title: 'Same', artist: 'Before' } }
  const changes = changesBetween(old, { ...old, fields: { ...old.fields, artist: '  After  ' } })
  assert('changes: only what differs', eq(changes.fields, { artist: 'After' }) && changes.cover.kind === 'keep')
  assert('numbers keep their total', numberKeepingTotal('5', '3/12') === '5/12' && numberKeepingTotal('5/6', '3/12') === '5/6' && numberKeepingTotal('5', null) === '5')
}

// ----------------------------------------------- the app's reader agrees --

async function readerAgrees() {
  const tag = id3v23([id3Frame('TIT2', bytes([0], utf8('x')))])
  const written = applyTags({ fields: { title: 'Nová píseň', track: '5' }, cover: { kind: 'keep' } }, mp3(40, tag), 'mp3')
  const read = await readTags(bytesSource(written), 'mp3')
  assert('reader: MP3 title and track', read.title === 'Nová píseň' && read.track === 5)
  const flacWritten = applyTags({ fields: { title: 'New' }, cover: { kind: 'keep' } }, flacFile(['TITLE=Old'], false, Uint8Array.of(0xff, 0xf8, 1, 2)), 'flac')
  const flacRead = await readTags(bytesSource(flacWritten), 'flac')
  assert('reader: FLAC title and length', flacRead.title === 'New' && flacRead.durationMs === 10_000)
  const mp4Written = applyMP4Tags({ fields: { title: 'Brand new title', track: '7' }, cover: { kind: 'keep' } }, taggedMP4(false).file)
  const mp4Read = await readTags(bytesSource(mp4Written), 'm4a')
  assert('reader: M4A title and track', mp4Read.title === 'Brand new title' && mp4Read.track === 7)
}

// ------------------------------------------------------------ server paths --

{
  const location = { path: '/home/user/media/Music/Artist/Album/01 Song.flac', size: 10 }
  const candidates = pathCandidates(location, { musicFolder: '' })
  assert('paths: the absolute path first', candidates[0] === '/home/user/media/Music/Artist/Album/01 Song.flac')
  assert('paths: leading folders dropped', candidates.includes('media/Music/Artist/Album/01 Song.flac') && candidates.includes('Artist/Album/01 Song.flac'))
  const withFolder = pathCandidates({ path: 'Artist/Album/01 Song.flac', libraryPath: '/data/music' }, { musicFolder: '/files/Music' })
  assert('paths: below the music folder', withFolder[0] === '/files/Music/Artist/Album/01 Song.flac', withFolder[0])
  const learned = learnPrefix('/home/user/media/Music/A/B/song.mp3', 'media/Music/A/B/song.mp3')
  assert('paths: learns both prefixes', eq(learned, { server: '/home/user/', remote: '' }), JSON.stringify(learned))
  const next = pathCandidates({ path: '/home/user/media/Music/C/D/x.mp3' }, { musicFolder: '', serverPrefix: '/home/user/', remotePrefix: '' })
  assert('paths: learned prefix used first', next[0] === 'media/Music/C/D/x.mp3', next[0])
  assert('paths: hidden upload copy', siblingPath('/a/b/song.mp3', 'kultr-upload') === '/a/b/.song.mp3.kultr-upload')
}

readerAgrees().then(() => {
  if (failures) {
    console.log(`\n${failures} failure(s)`)
    process.exit(1)
  }
})
