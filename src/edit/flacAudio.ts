import { ByteBuilder, EditError, be, beBytes, concat, damaged, nothingLeft, type Bytes } from './bytes'
import { CUE_SHEET, FLACMetadata, SEEK_TABLE, STREAM_INFO } from './flacTags'
import type { Span } from './plan'
import { t } from '@/i18n'

/**
 * FLAC cut without decoding: whole frames (usually 4096 samples, about a
 * tenth of a second) are kept or dropped and numbered again, so the sound
 * stays exactly as it was. Kultr for iOS decodes and encodes again to cut to
 * the sample; the desktop has no FLAC encoder, so it cuts between frames.
 */

export interface StreamInfo {
  minBlock: number
  maxBlock: number
  sampleRate: number
  channels: number
  bits: number
  totalSamples: number
}

export function streamInfo(data: Bytes): StreamInfo | null {
  if (data.length < 34) return null
  const sampleRate = (data[10] << 12) | (data[11] << 4) | (data[12] >> 4)
  const channels = ((data[12] >> 1) & 7) + 1
  const bits = (((data[12] & 1) << 4) | (data[13] >> 4)) + 1
  const totalSamples = (data[13] & 0x0f) * 2 ** 32 + be(data, 14, 4)
  if (!sampleRate) return null
  return { minBlock: be(data, 0, 2), maxBlock: be(data, 2, 2), sampleRate, channels, bits, totalSamples }
}

// ------------------------------------------------------------------ CRCs --

const CRC8 = new Uint8Array(256)
const CRC16 = new Uint16Array(256)
for (let n = 0; n < 256; n++) {
  let c8 = n
  for (let k = 0; k < 8; k++) c8 = c8 & 0x80 ? ((c8 << 1) ^ 0x07) & 0xff : (c8 << 1) & 0xff
  CRC8[n] = c8
  let c16 = n << 8
  for (let k = 0; k < 8; k++) c16 = c16 & 0x8000 ? ((c16 << 1) ^ 0x8005) & 0xffff : (c16 << 1) & 0xffff
  CRC16[n] = c16
}

export function crc8(b: Bytes, from = 0, to = b.length): number {
  let crc = 0
  for (let i = from; i < to; i++) crc = CRC8[crc ^ b[i]]
  return crc
}

export function crc16(b: Bytes, from = 0, to = b.length): number {
  let crc = 0
  for (let i = from; i < to; i++) crc = ((crc << 8) ^ CRC16[((crc >> 8) ^ b[i]) & 0xff]) & 0xffff
  return crc
}

// ---------------------------------------------------------------- frames --

export interface FlacFrame {
  offset: number
  length: number
  /** The bytes of the header, up to and with its CRC-8. */
  headerLength: number
  /** Where the coded frame or sample number starts and how long it is. */
  numberLength: number
  blockSize: number
  /** 1 when the stream numbers its frames by sample rather than by frame. */
  variable: boolean
  number: number
  /** The first sample of the frame, counted from the start of the stream. */
  sampleStart: number
}

const BLOCK_SIZES = [0, 192, 576, 1152, 2304, 4608, -1, -2, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768]

/** The frame header at `i`, checked against its CRC-8, or null. */
export function frameHeader(b: Bytes, i: number): Omit<FlacFrame, 'length' | 'sampleStart'> | null {
  if (i + 6 > b.length || b[i] !== 0xff || (b[i + 1] & 0xfe) !== 0xf8) return null
  const sizeCode = b[i + 2] >> 4
  const rateCode = b[i + 2] & 0x0f
  const channels = b[i + 3] >> 4
  if (sizeCode === 0 || rateCode === 15 || channels > 10 || b[i + 3] & 1) return null
  // The frame or sample number, coded like UTF-8 (up to 36 bits).
  const first = b[i + 4]
  let extra = 0
  let number = 0
  if (first < 0x80) number = first
  else if ((first & 0xe0) === 0xc0) (extra = 1), (number = first & 0x1f)
  else if ((first & 0xf0) === 0xe0) (extra = 2), (number = first & 0x0f)
  else if ((first & 0xf8) === 0xf0) (extra = 3), (number = first & 0x07)
  else if ((first & 0xfc) === 0xf8) (extra = 4), (number = first & 0x03)
  else if ((first & 0xfe) === 0xfc) (extra = 5), (number = first & 0x01)
  else if (first === 0xfe) (extra = 6), (number = 0)
  else return null
  let at = i + 5
  for (let k = 0; k < extra; k++, at++) {
    if (at >= b.length || (b[at] & 0xc0) !== 0x80) return null
    number = number * 64 + (b[at] & 0x3f)
  }
  let blockSize = BLOCK_SIZES[sizeCode]
  if (blockSize === -1) {
    blockSize = b[at] + 1
    at += 1
  } else if (blockSize === -2) {
    blockSize = be(b, at, 2) + 1
    at += 2
  }
  if (rateCode === 12) at += 1
  else if (rateCode === 13 || rateCode === 14) at += 2
  if (at >= b.length || crc8(b, i, at) !== b[at]) return null
  return { offset: i, headerLength: at + 1 - i, numberLength: 1 + extra, blockSize, variable: Boolean(b[i + 1] & 1), number }
}

/**
 * Every frame from `start`: a frame ends where the next valid header
 * begins and the CRC-16 just before it matches what came before.
 */
export function flacFrames(b: Bytes, start: number): FlacFrame[] {
  const frames: FlacFrame[] = []
  let i = start
  // The first frame can follow a little junk.
  while (i + 6 <= b.length && !frameHeader(b, i)) i++
  let samples = 0
  while (i < b.length) {
    const header = frameHeader(b, i)
    if (!header) break
    let crc = 0
    let p = i
    let end = -1
    for (let j = i + header.headerLength + 3; j + 1 < b.length; j++) {
      if (b[j] !== 0xff || (b[j + 1] & 0xfe) !== 0xf8) continue
      while (p < j - 2) crc = ((crc << 8) ^ CRC16[((crc >> 8) ^ b[p++]) & 0xff]) & 0xffff
      if (crc !== ((b[j - 2] << 8) | b[j - 1])) continue
      const next = frameHeader(b, j)
      if (next && next.variable === header.variable) {
        end = j
        break
      }
    }
    if (end < 0) {
      // The last frame: to the end of the file, or before a tag left after it.
      end = b.length
      if (crc16(b, i, end - 2) !== be(b, end - 2, 2) && b.length - 128 > i && crc16(b, i, b.length - 130) === be(b, b.length - 130, 2)) {
        end = b.length - 128
      }
    }
    frames.push({ ...header, length: end - i, sampleStart: samples })
    samples += header.blockSize
    i = end
    if (end >= b.length) break
  }
  return frames
}

/** The frame or sample number, coded like UTF-8. */
export function codedNumber(value: number): number[] {
  if (value < 0x80) return [value]
  const bytes: number[] = []
  let v = value
  let length = 2
  while (length < 7 && v >= 2 ** (5 * length + 1)) length++
  for (let k = 0; k < length - 1; k++) {
    bytes.unshift(0x80 | (v % 64))
    v = Math.floor(v / 64)
  }
  const mark = length === 7 ? 0xfe : (0xff << (8 - length)) & 0xff
  bytes.unshift(mark | v)
  return bytes
}

/** `frame` with a new number and both CRCs worked out again. */
function renumbered(b: Bytes, frame: FlacFrame, number: number): Bytes {
  const head = concat([
    b.subarray(frame.offset, frame.offset + 4),
    codedNumber(number),
    b.subarray(frame.offset + 4 + frame.numberLength, frame.offset + frame.headerLength - 1),
  ])
  const body = b.subarray(frame.offset + frame.headerLength, frame.offset + frame.length - 2)
  const out = new Uint8Array(head.length + 1 + body.length + 2)
  out.set(head, 0)
  out[head.length] = crc8(head)
  out.set(body, head.length + 1)
  const crc = crc16(out, 0, out.length - 2)
  out[out.length - 2] = crc >> 8
  out[out.length - 1] = crc & 0xff
  return out
}

/** The length in milliseconds, from the stream info. */
export function flacDurationMs(b: Bytes): number {
  const meta = FLACMetadata.parse(b)
  const info = meta ? streamInfo(meta.streamInfo) : null
  return info ? Math.round((info.totalSamples * 1000) / info.sampleRate) : 0
}

/** The FLAC file `b` with only the frames whose middle is inside `kept`, its stream info and seek table made to match. */
export function cutFlac(b: Bytes, kept: Span[]): { meta: FLACMetadata; audio: Bytes } {
  const meta = FLACMetadata.parse(b)
  const info = meta ? streamInfo(meta.streamInfo) : null
  if (!meta || !info) throw damaged()
  const frames = flacFrames(b, meta.audioOffset)
  if (!frames.length) throw damaged()
  if (info.totalSamples && Math.abs(frames[frames.length - 1].sampleStart + frames[frames.length - 1].blockSize - info.totalSamples) > info.maxBlock) {
    throw new EditError(t("Kultr couldn't read every part of this FLAC file, so it left it alone."))
  }
  const rate = info.sampleRate
  const chosen = frames.filter((frame) => {
    const middle = ((frame.sampleStart + frame.blockSize / 2) * 1000) / rate
    return kept.some(([from, to]) => middle >= from && middle < to)
  })
  if (!chosen.length) throw nothingLeft()

  const audio = new ByteBuilder()
  const points: number[][] = []
  let samples = 0
  let minFrame = Infinity
  let maxFrame = 0
  let nextPoint = 0
  chosen.forEach((frame, index) => {
    if (samples >= nextPoint) {
      // A seek point about every ten seconds.
      points.push([samples, audio.length, frame.blockSize])
      nextPoint = samples + rate * 10
    }
    const bytes = renumbered(b, frame, frame.variable ? samples : index)
    audio.push(bytes)
    minFrame = Math.min(minFrame, bytes.length)
    maxFrame = Math.max(maxFrame, bytes.length)
    samples += frame.blockSize
  })

  const si = meta.streamInfo.slice()
  si.set(beBytes(minFrame, 3), 4)
  si.set(beBytes(maxFrame, 3), 7)
  si[13] = (si[13] & 0xf0) | Math.floor(samples / 2 ** 32)
  si.set(beBytes(samples % 2 ** 32, 4), 14)
  // The checksum of the sound no longer matches; zero means "not worked out".
  si.fill(0, 18, 34)
  const seek = concat(points.map(([sample, offset, size]) => concat([beBytes(sample, 8), beBytes(offset, 8), beBytes(size, 2)])))
  const blocks = meta.blocks.filter((block) => block.type !== STREAM_INFO && block.type !== SEEK_TABLE && block.type !== CUE_SHEET)
  meta.blocks = [{ type: STREAM_INFO, data: si }, { type: SEEK_TABLE, data: seek }, ...blocks]
  return { meta, audio: audio.bytes() }
}
