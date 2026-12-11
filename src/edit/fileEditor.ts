import { damaged, fromLatin1, matches, unsupported, type Bytes } from './bytes'
import { cutFlac, flacDurationMs } from './flacAudio'
import { FLACMetadata } from './flacTags'
import { ID3Tag, ID3v1 } from './id3'
import { audioBounds, cutMP3, mp3DurationMs, mp3Frame } from './mp3Audio'
import { cutMP4, mp4DurationMs } from './mp4Audio'
import { applyMP4Tags, isMP4, mp4Codec, mp4Values } from './mp4Tags'
import { applyPCMTags, cutPCM, pcmDurationMs, pcmValues } from './pcmAudio'
import type { Span } from './plan'
import { emptyValues, isEmptyChanges, offer, type TagChanges, type TagValues } from './tags'

/**
 * Reads, changes and cuts every editable format, all in memory and without
 * decoding the sound: MP3 by frame, AAC and Apple Lossless by packet, FLAC by
 * frame, WAV and AIFF to the sample. The desktop's counterpart of Kultr for
 * iOS's AudioFileEditor and AudioEditing.
 */
export type EditableFormat = 'mp3' | 'flac' | 'mp4' | 'wav' | 'aiff'

/** The file types that can be edited, by extension. */
export { EDITABLE_EXTENSIONS } from './formats'

export function detectFormat(b: Bytes, fileExtension: string): EditableFormat | null {
  if (isMP4(b)) return 'mp4'
  if (matches(b, 0, 'RIFF') && matches(b, 8, 'WAVE')) return 'wav'
  if (matches(b, 0, 'FORM') && (matches(b, 8, 'AIFF') || matches(b, 8, 'AIFC'))) return 'aiff'
  let offset = 0
  for (let tag = ID3Tag.parse(b, offset); tag; tag = ID3Tag.parse(b, offset)) offset += tag.length
  if (matches(b, offset, 'fLaC')) return 'flac'
  const ext = fileExtension.toLowerCase()
  if (['mp3', 'mp2', 'mpga'].includes(ext) || mp3Frame(b, offset)) return 'mp3'
  return null
}

/** What the file is and what is in it, for the editor. */
export interface Opened {
  format: EditableFormat
  codec: string | null
  values: TagValues
  durationMs: number
  /** Whether the sound can be cut (tags can always be written). */
  canCut: boolean
}

export function openFile(b: Bytes, fileExtension: string): Opened {
  const format = detectFormat(b, fileExtension)
  if (!format) throw unsupported()
  const codec = format === 'mp4' ? mp4Codec(b) : null
  return {
    format,
    codec,
    values: valuesOf(b, format),
    durationMs: durationOf(b, format),
    canCut: format !== 'mp4' || codec === 'mp4a' || codec === 'alac',
  }
}

export function durationOf(b: Bytes, format: EditableFormat): number {
  switch (format) {
    case 'mp3':
      return mp3DurationMs(b)
    case 'flac':
      return flacDurationMs(b)
    case 'mp4':
      return mp4DurationMs(b)
    case 'wav':
    case 'aiff':
      return pcmDurationMs(b)
  }
}

export function valuesOf(b: Bytes, format: EditableFormat): TagValues {
  switch (format) {
    case 'mp3': {
      const values = emptyValues()
      let offset = 0
      for (let parsed = ID3Tag.parse(b, offset); parsed; parsed = ID3Tag.parse(b, offset)) {
        const found = parsed.tag.values()
        for (const [field, value] of Object.entries(found.fields)) offer(values, field as keyof typeof found.fields, value)
        values.cover ??= found.cover
        offset += parsed.length
      }
      const range = ID3v1.range(b)
      if (range) {
        const v1 = b.subarray(range[0], range[1])
        const field = (start: number, length: number) => {
          const bytes = v1.subarray(start, start + length)
          const end = bytes.indexOf(0)
          return fromLatin1(end >= 0 ? bytes.subarray(0, end) : bytes)
        }
        offer(values, 'title', field(3, 30))
        offer(values, 'artist', field(33, 30))
        offer(values, 'album', field(63, 30))
        offer(values, 'year', field(93, 4))
      }
      return values
    }
    case 'flac':
      return FLACMetadata.parse(b)?.values() ?? emptyValues()
    case 'mp4':
      return mp4Values(b)
    case 'wav':
    case 'aiff':
      return pcmValues(b)
  }
}

/** `b` with `changes` written into its tags. */
export function applyTags(changes: TagChanges, b: Bytes, format: EditableFormat): Bytes {
  if (isEmptyChanges(changes)) return b
  switch (format) {
    case 'mp3': {
      let offset = 0
      let merged: ID3Tag | null = null
      for (let parsed = ID3Tag.parse(b, offset); parsed; parsed = ID3Tag.parse(b, offset)) {
        if (merged) {
          // A second tag right after the first: keep what only it has.
          const ids = new Set(merged.frames.map((frame) => frame.id))
          merged.frames.push(...parsed.tag.frames.filter((frame) => !ids.has(frame.id)))
        } else {
          merged = parsed.tag
        }
        offset += parsed.length
      }
      const tag = merged ?? new ID3Tag(4)
      tag.apply(changes)
      const rest = b.slice(offset)
      const range = ID3v1.range(rest)
      if (range) ID3v1.apply(changes, rest.subarray(range[0], range[1]))
      const head = tag.render()
      const out = new Uint8Array(head.length + rest.length)
      out.set(head, 0)
      out.set(rest, head.length)
      return out
    }
    case 'flac': {
      const meta = FLACMetadata.parse(b)
      if (!meta) throw damaged()
      meta.apply(changes)
      return meta.render(b.subarray(meta.audioOffset))
    }
    case 'mp4':
      return applyMP4Tags(changes, b)
    case 'wav':
    case 'aiff':
      return applyPCMTags(changes, b)
  }
}

/**
 * The edited song: `kept` is null when only the tags change. `input` is
 * never changed; the result is a new array.
 */
export function renderEdit(input: Bytes, fileExtension: string, kept: Span[] | null, changes: TagChanges): Bytes {
  const format = detectFormat(input, fileExtension)
  if (!format) throw unsupported()
  if (!kept) return applyTags(changes, input, format)
  switch (format) {
    case 'mp3':
      return applyTags(changes, cutMP3(input, kept), format)
    case 'wav':
    case 'aiff':
      return applyTags(changes, cutPCM(input, kept), format)
    case 'flac': {
      const { meta, audio } = cutFlac(input, kept)
      meta.apply(changes)
      return meta.render(audio)
    }
    case 'mp4': {
      const codec = mp4Codec(input)
      if (codec !== 'mp4a' && codec !== 'alac') throw unsupported()
      return applyMP4Tags(changes, cutMP4(input, kept), { afterCut: true })
    }
  }
}

/** How a format is cut, for the line under the waveform. */
export function cutPrecision(format: EditableFormat, codec: string | null): 'frame' | 'packet' | 'block' | 'sample' {
  if (format === 'mp3') return 'frame'
  if (format === 'flac' || (format === 'mp4' && codec === 'alac')) return 'block'
  if (format === 'mp4') return 'packet'
  return 'sample'
}

export { audioBounds }
