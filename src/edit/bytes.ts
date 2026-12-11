/**
 * Reading and writing numbers and text in byte arrays, for the file editors.
 * Out-of-range reads give 0. A port of Kultr for iOS's Bytes.swift.
 */

import { t } from '@/i18n'

export type Bytes = Uint8Array

/** A big-endian number of `count` bytes (up to 8; exact below 2^53). */
export function be(b: Bytes, i: number, count: number): number {
  if (i < 0 || count <= 0 || i + count > b.length) return 0
  let value = 0
  for (let k = 0; k < count; k++) value = value * 256 + b[i + k]
  return value
}

export function le(b: Bytes, i: number, count: number): number {
  if (i < 0 || count <= 0 || i + count > b.length) return 0
  let value = 0
  for (let k = count - 1; k >= 0; k--) value = value * 256 + b[i + k]
  return value
}

export function beBytes(value: number, count: number): Bytes {
  const out = new Uint8Array(count)
  let v = Math.max(0, Math.floor(value))
  for (let k = count - 1; k >= 0; k--) {
    out[k] = v % 256
    v = Math.floor(v / 256)
  }
  return out
}

export function leBytes(value: number, count: number): Bytes {
  return beBytes(value, count).reverse()
}

/** ID3's 28-bit numbers: seven bits in each of four bytes. */
export function syncsafe(b: Bytes, i: number): number {
  if (i < 0 || i + 4 > b.length) return 0
  return ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f)
}

export function syncsafeBytes(value: number): Bytes {
  return Uint8Array.of((value >> 21) & 0x7f, (value >> 14) & 0x7f, (value >> 7) & 0x7f, value & 0x7f)
}

/** A four-character code, read as Latin-1 so MP4's "©nam" survives. */
export function fourCC(b: Bytes, i: number): string {
  if (i < 0 || i + 4 > b.length) return ''
  return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])
}

export function fourCCBytes(code: string): Bytes {
  const out = new Uint8Array([0x20, 0x20, 0x20, 0x20])
  for (let k = 0; k < Math.min(4, code.length); k++) out[k] = code.charCodeAt(k) & 0xff
  return out
}

export function matches(b: Bytes, i: number, text: string): boolean {
  if (i < 0 || i + text.length > b.length) return false
  for (let k = 0; k < text.length; k++) if (b[i + k] !== text.charCodeAt(k)) return false
  return true
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')

export const utf8 = (text: string): Bytes => encoder.encode(text)
export const fromUtf8 = (b: Bytes): string => decoder.decode(b)

/** Text as Latin-1 when it fits, for the old formats that only take that. */
export function latin1(text: string): Bytes | null {
  const out = new Uint8Array(text.length)
  for (let k = 0; k < text.length; k++) {
    const code = text.charCodeAt(k)
    if (code > 0xff) return null
    out[k] = code
  }
  return out
}

export function latin1Lossy(text: string): Bytes {
  const out = new Uint8Array(text.length)
  for (let k = 0; k < text.length; k++) {
    const code = text.charCodeAt(k)
    out[k] = code > 0xff ? 0x3f : code
  }
  return out
}

export function fromLatin1(b: Bytes): string {
  let text = ''
  for (let k = 0; k < b.length; k += 4096) text += String.fromCharCode(...b.subarray(k, k + 4096))
  return text
}

export function fromUtf16(b: Bytes, littleEndian: boolean): string {
  let text = ''
  const units: number[] = []
  for (let k = 0; k + 1 < b.length; k += 2) {
    units.push(littleEndian ? b[k] | (b[k + 1] << 8) : (b[k] << 8) | b[k + 1])
    if (units.length === 4096) {
      text += String.fromCharCode(...units)
      units.length = 0
    }
  }
  return text + String.fromCharCode(...units)
}

export function utf16le(text: string): Bytes {
  const out = new Uint8Array(text.length * 2)
  for (let k = 0; k < text.length; k++) {
    const code = text.charCodeAt(k)
    out[2 * k] = code & 0xff
    out[2 * k + 1] = code >> 8
  }
  return out
}

/** Every part, one after another, in one array. */
export function concat(parts: (Bytes | number[])[]): Bytes {
  let length = 0
  for (const part of parts) length += part.length
  const out = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Collects parts and joins them once at the end. */
export class ByteBuilder {
  private parts: Bytes[] = []
  length = 0

  push(...parts: (Bytes | number[])[]): this {
    for (const part of parts) {
      const bytes = part instanceof Uint8Array ? part : Uint8Array.from(part)
      this.parts.push(bytes)
      this.length += bytes.length
    }
    return this
  }

  bytes(): Bytes {
    return concat(this.parts)
  }
}

export function equalBytes(a: Bytes | null | undefined, b: Bytes | null | undefined): boolean {
  if (!a || !b) return a === b || (!a && !b)
  if (a.length !== b.length) return false
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false
  return true
}

/** What went wrong while changing a file, in words for the person editing it. */
export class EditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EditError'
  }
}

export const unsupported = () => new EditError(t("Kultr can't edit this kind of file. MP3, FLAC, M4A, WAV and AIFF files work."))
export const damaged = () => new EditError(t("The file doesn't look like what its name says, so Kultr left it alone."))
export const nothingLeft = () => new EditError(t('Nothing would be left of the song.'))
