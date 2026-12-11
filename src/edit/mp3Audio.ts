import { ByteBuilder, beBytes, concat, damaged, fromUtf8, le, matches, nothingLeft, utf8, type Bytes } from './bytes'
import { ID3Tag, ID3v1 } from './id3'
import type { Span } from './plan'

/**
 * MP3s cut without re-encoding: whole frames (about 26 ms each) are kept or
 * dropped. A frame right after a cut that borrows bits from a dropped frame
 * (MP3's bit reservoir) is made silent rather than left to crackle, and the
 * Xing/Info header is rewritten so players get the new length right. A port
 * of Kultr for iOS's MP3Audio.swift.
 */
export interface MP3Frame {
  offset: number
  length: number
  mpeg1: boolean
  layer: number
  protected: boolean
  mono: boolean
  sampleRate: number
  samples: number
}

const sideInfoLength = (f: MP3Frame) => (f.layer === 3 ? (f.mpeg1 ? (f.mono ? 17 : 32) : f.mono ? 9 : 17) : 0)
const sideInfoOffset = (f: MP3Frame) => 4 + (f.protected ? 2 : 0)
const mainDataLength = (f: MP3Frame) => Math.max(0, f.length - sideInfoOffset(f) - sideInfoLength(f))

const BITRATES = [
  [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
]
const RATES = [
  [44100, 48000, 32000],
  [22050, 24000, 16000],
  [11025, 12000, 8000],
]

export function mp3Frame(b: Bytes, i: number): MP3Frame | null {
  if (i < 0 || i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null
  const version = (b[i + 1] >> 3) & 3
  const layerBits = (b[i + 1] >> 1) & 3
  if (version === 1 || layerBits === 0) return null
  const bitrateIndex = b[i + 2] >> 4
  const rateIndex = (b[i + 2] >> 2) & 3
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null
  const mpeg1 = version === 3
  const layer = 4 - layerBits
  const sampleRate = RATES[mpeg1 ? 0 : version === 2 ? 1 : 2][rateIndex]
  const table = mpeg1 ? layer - 1 : layer === 1 ? 3 : 4
  const bitrate = BITRATES[table][bitrateIndex] * 1000
  const padding = (b[i + 2] >> 1) & 1
  let length: number
  if (layer === 1) length = (Math.floor((12 * bitrate) / sampleRate) + padding) * 4
  else if (layer === 2) length = Math.floor((144 * bitrate) / sampleRate) + padding
  else length = Math.floor(((mpeg1 ? 144 : 72) * bitrate) / sampleRate) + padding
  if (length <= 4) return null
  const samples = layer === 1 ? 384 : layer === 2 || mpeg1 ? 1152 : 576
  return { offset: i, length, mpeg1, layer, protected: (b[i + 1] & 1) === 0, mono: b[i + 3] >> 6 === 3, sampleRate, samples }
}

/** Where the audio starts (after ID3v2) and ends (before APE, Lyrics3 and ID3v1 at the end). */
export function audioBounds(b: Bytes): [number, number] {
  let start = 0
  for (let tag = ID3Tag.parse(b, start); tag; tag = ID3Tag.parse(b, start)) start += tag.length
  let end = b.length
  if (ID3v1.range(b)) end -= 128
  if (end - 32 >= start && matches(b, end - 32, 'APETAGEX')) {
    const size = le(b, end - 32 + 12, 4)
    const flags = le(b, end - 32 + 20, 4)
    end -= size + (flags >= 0x80000000 ? 32 : 0)
  }
  if (end - 15 >= start && matches(b, end - 9, 'LYRICS200')) {
    const size = Number(fromUtf8(b.subarray(end - 15, end - 9)))
    if (Number.isFinite(size)) end -= size + 15
  }
  return [start, Math.max(start, Math.min(end, b.length))]
}

/** Every frame between `start` and `end`, skipping junk between them. */
export function mp3Frames(b: Bytes, start: number, end: number): MP3Frame[] {
  const result: MP3Frame[] = []
  let i = start
  let stream: { mpeg1: boolean; layer: number; sampleRate: number } | null = null
  while (i + 4 <= end) {
    const f = mp3Frame(b, i)
    if (f && i + f.length <= end) {
      if (stream) {
        if (stream.mpeg1 === f.mpeg1 && stream.layer === f.layer && stream.sampleRate === f.sampleRate) {
          result.push(f)
          i += f.length
          continue
        }
      } else {
        // The first frame counts only if another one follows it.
        const next = i + f.length
        const following = mp3Frame(b, next)
        const same = following && following.mpeg1 === f.mpeg1 && following.layer === f.layer && following.sampleRate === f.sampleRate
        if (next + 4 > end || same) {
          stream = { mpeg1: f.mpeg1, layer: f.layer, sampleRate: f.sampleRate }
          result.push(f)
          i += f.length
          continue
        }
      }
    }
    i++
  }
  return result
}

/** "Xing", "Info" or "VBRI" when `f` is a header frame rather than sound. */
export function headerKind(b: Bytes, f: MP3Frame): string | null {
  const at = f.offset + sideInfoOffset(f) + sideInfoLength(f)
  if (matches(b, at, 'Xing')) return 'Xing'
  if (matches(b, at, 'Info')) return 'Info'
  if (matches(b, f.offset + 36, 'VBRI')) return 'VBRI'
  return null
}

export function mainDataBegin(bytes: Bytes, f: MP3Frame): number {
  const s = sideInfoOffset(f)
  if (s + 1 >= bytes.length) return 0
  return f.mpeg1 ? (bytes[s] << 1) | (bytes[s + 1] >> 7) : bytes[s]
}

/** Clears a frame's side info, which makes it decode as silence, and fixes its checksum. */
function silence(bytes: Bytes, f: MP3Frame): void {
  const s = sideInfoOffset(f)
  bytes.fill(0, s, Math.min(bytes.length, s + sideInfoLength(f)))
  if (f.protected && bytes.length >= s + sideInfoLength(f)) {
    const crc = mp3Crc16(concat([bytes.subarray(2, 4), bytes.subarray(s, s + sideInfoLength(f))]))
    bytes[4] = crc >> 8
    bytes[5] = crc & 0xff
  }
}

export function mp3Crc16(data: Bytes): number {
  let crc = 0xffff
  for (const byte of data) {
    crc ^= byte << 8
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

/** The length in milliseconds, counted from the frames. */
export function mp3DurationMs(b: Bytes): number {
  const [start, end] = audioBounds(b)
  const all = mp3Frames(b, start, end)
  if (all.length && headerKind(b, all[0])) all.shift()
  const first = all[0]
  if (!first) return 0
  return Math.floor((all.length * first.samples * 1000) / first.sampleRate)
}

export function cutMP3(b: Bytes, kept: Span[]): Bytes {
  const [start, end] = audioBounds(b)
  const all = mp3Frames(b, start, end)
  if (!all.length) throw damaged()
  let header: MP3Frame | null = null
  let headerType: string | null = null
  const kind = headerKind(b, all[0])
  if (kind) {
    header = all.shift()!
    headerType = kind
  }
  const firstAudio = all[0]
  if (!firstAudio) throw damaged()
  const msPerFrame = (firstAudio.samples * 1000) / firstAudio.sampleRate

  // A frame stays when its middle falls inside a kept piece.
  const chosen: number[] = []
  for (const [from, to] of kept) {
    const first = Math.max(0, Math.ceil(from / msPerFrame - 0.5))
    const last = Math.min(all.length, Math.ceil(to / msPerFrame - 0.5))
    for (let k = first; k < last; k++) chosen.push(k)
  }
  if (!chosen.length) throw nothingLeft()

  const audio = new ByteBuilder()
  const offsets: number[] = []
  let reservoir = 0
  let previous: number | null = null
  for (const index of chosen) {
    const f = all[index]
    const joined = previous !== null ? index === previous + 1 : index === 0
    if (!joined) reservoir = 0
    const bytes = b.slice(f.offset, f.offset + f.length)
    if (f.layer === 3) {
      if (mainDataBegin(bytes, f) > reservoir) silence(bytes, f)
      reservoir += mainDataLength(f)
    }
    offsets.push(audio.length)
    audio.push(bytes)
    previous = index
  }

  let head: Bytes = new Uint8Array(0)
  if (header && headerType) {
    head = b.slice(header.offset, header.offset + header.length)
    head.fill(0, 4)
    head[1] |= 0x01 // no checksum on the header frame
    const plain = { ...header, protected: false }
    const at = sideInfoOffset(plain) + sideInfoLength(plain)
    const tag = headerType === 'Info' ? 'Info' : 'Xing'
    const total = head.length + audio.length
    if (head.length >= at + 16) {
      const withTOC = head.length >= at + 116
      const fields: number[] = [...utf8(tag), ...beBytes(withTOC ? 7 : 3, 4), ...beBytes(chosen.length, 4), ...beBytes(total, 4)]
      if (withTOC) {
        for (let k = 0; k < 100; k++) {
          const frameIndex = Math.min(offsets.length - 1, Math.floor((k / 100) * offsets.length))
          const position = head.length + offsets[frameIndex]
          fields.push(Math.min(255, Math.floor((position * 256) / Math.max(1, total))))
        }
      }
      head.set(fields, at)
    } else {
      head = new Uint8Array(0)
    }
  }
  return concat([b.subarray(0, start), head, audio.bytes(), b.subarray(end)])
}

