/**
 * The locks behind Konnekt. Everything the devices tell each other is
 * encrypted here before the messenger gets it, with keys it never sees. The
 * same in Kultr for iOS and Android; docs/KONNEKT.md has the details
 * and tests/connect.test.ts the values all three have to arrive at.
 */

/** Bytes in memory of their own, as WebCrypto's types want them. */
export type Bytes = Uint8Array<ArrayBuffer>

const text = new TextEncoder()
const plain = new TextDecoder()

export const utf8 = (value: string): Bytes => text.encode(value) as Bytes

export const randomBytes = (count: number): Bytes => crypto.getRandomValues(new Uint8Array(count))

/** Whether this page can encrypt: browsers only offer it over HTTPS or on localhost. */
export const canEncrypt = (): boolean => typeof crypto !== 'undefined' && Boolean(crypto.subtle)

export function toBase64url(bytes: Uint8Array): string {
  let binary = ''
  // In pieces: a whole queue is more arguments than a call takes.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(value: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('not base64url')
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function joined(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

export async function hkdf(secret: Bytes, info: string, salt: Bytes = new Uint8Array(0)): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) }, key, 256))
}

const aesKey = (raw: Bytes) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

async function encrypt(key: CryptoKey, value: Bytes, context: string, nonce = randomBytes(12)): Promise<Bytes> {
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8(context) }, key, value)
  return joined(nonce, new Uint8Array(sealed))
}

async function decrypt(key: CryptoKey, value: Bytes, context: string): Promise<Bytes> {
  if (value.length < 28) throw new Error('too short')
  const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: value.slice(0, 12), additionalData: utf8(context) }, key, value.slice(12))
  return new Uint8Array(opened)
}

/**
 * One of a room's two locks: `g` is the group's own talk, and `l` is how a
 * device that isn't in the group yet asks to be let in.
 */
export class Lock {
  private constructor(
    private readonly kind: 'g' | 'l',
    private readonly room: string,
    private readonly key: CryptoKey,
  ) {}

  static async group(secret: Bytes): Promise<Lock> {
    return new Lock('g', await roomOf(secret), await aesKey(await hkdf(secret, 'kultr/messages/1')))
  }

  static async link(room: string, linkKey: Bytes): Promise<Lock> {
    return new Lock('l', room, await aesKey(await hkdf(linkKey, 'kultr/link/1')))
  }

  /** Whether `message` was locked with this kind of lock. */
  fits(message: string): boolean {
    return message.startsWith(this.kind)
  }

  async seal(value: unknown, nonce?: Bytes): Promise<string> {
    return this.kind + toBase64url(await encrypt(this.key, utf8(JSON.stringify(value)), `${this.kind}:${this.room}`, nonce))
  }

  /** What was sealed, or null when it was not made with this key. */
  async open(message: string): Promise<unknown> {
    if (!this.fits(message)) return null
    try {
      return JSON.parse(plain.decode(await decrypt(this.key, fromBase64url(message.slice(1)), `${this.kind}:${this.room}`)))
    } catch {
      return null
    }
  }
}

/** The room a group meets in, worked out from its secret. */
export const roomOf = async (secret: Bytes): Promise<string> => toBase64url(await hkdf(secret, 'kultr/room/1'))

// ---------------------------------------------------------- letting one in --

export interface KeyPair {
  /** The public half, 65 bytes, as base64url. */
  pub: string
  key: CryptoKey
}

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const

export async function newKeyPair(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits'])
  return { pub: toBase64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), key: pair.privateKey }
}

/** The key two devices share: `asker` and `giver` are their public halves, in that order on both sides. */
async function sharedKey(mine: CryptoKey, theirs: string, asker: string, giver: string): Promise<CryptoKey> {
  const pub = await crypto.subtle.importKey('raw', fromBase64url(theirs), CURVE, false, [])
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, mine, 256))
  return aesKey(await hkdf(secret, 'kultr/allow/1', joined(fromBase64url(asker), fromBase64url(giver))))
}

/** Something only the device `id` with the public key `asker` can open. */
export async function boxFor(id: string, asker: string, value: unknown): Promise<{ pub: string; box: string }> {
  const mine = await newKeyPair()
  const key = await sharedKey(mine.key, asker, asker, mine.pub)
  return { pub: mine.pub, box: toBase64url(await encrypt(key, utf8(JSON.stringify(value)), `allow:${id}`)) }
}

/**
 * The secret of a visit: what two devices share once one has typed the code
 * the other shows. Both put in a key of their own, so knowing the code later
 * on doesn't open what they say.
 */
export async function visitSecret(mine: KeyPair, theirs: string, guest: string, host: string, door: Bytes): Promise<Bytes> {
  const pub = await crypto.subtle.importKey('raw', fromBase64url(theirs), CURVE, false, [])
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, mine.key, 256))
  return hkdf(secret, 'kultr/visit/1', joined(fromBase64url(guest), fromBase64url(host), door))
}

// ----------------------------------------------------- passing a login on --

/**
 * What a signed-in device and a new one share once the new one's code was
 * typed in: made like a visit's secret, but only ever used for one box with
 * a login in it.
 */
export async function loginSecret(mine: KeyPair, theirs: string, giver: string, taker: string, door: Bytes): Promise<Bytes> {
  const pub = await crypto.subtle.importKey('raw', fromBase64url(theirs), CURVE, false, [])
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, mine.key, 256))
  return hkdf(secret, 'kultr/login/1', joined(fromBase64url(giver), fromBase64url(taker), door))
}

export async function sealLogin(secret: Bytes, room: string, value: unknown, nonce?: Bytes): Promise<string> {
  return toBase64url(await encrypt(await aesKey(secret), utf8(JSON.stringify(value)), `login:${room}`, nonce))
}

/** What was sealed, or null when it was not made with this secret. */
export async function openLogin(secret: Bytes, room: string, box: string): Promise<unknown> {
  try {
    return JSON.parse(plain.decode(await decrypt(await aesKey(secret), fromBase64url(box), `login:${room}`)))
  } catch {
    return null
  }
}

export async function openBox(id: string, mine: KeyPair, giver: string, box: string): Promise<unknown> {
  const key = await sharedKey(mine.key, giver, mine.pub, giver)
  return JSON.parse(plain.decode(await decrypt(key, fromBase64url(box), `allow:${id}`)))
}

const CHECK = 'kultr/check/2'

const sha256 = async (value: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', value))

/**
 * What a device says before anything else when it asks to be let in: it ties
 * the device to its key and to `r` (16 random bytes) without showing them.
 */
export const commitment = async (pub: string, r: Bytes): Promise<string> => toBase64url(await sha256(joined(fromBase64url(pub), r)))

/**
 * The group's answer to it. Only a device that has the group's secret can
 * work it out, and only for this while (`step`), so nobody can collect
 * answers beforehand. The same on every device of the group.
 */
export function checkAnswer(secret: Bytes, c: string, step: number): Promise<Bytes> {
  const when = new DataView(new ArrayBuffer(8))
  when.setBigUint64(0, BigInt(step))
  return hkdf(secret, CHECK, joined(fromBase64url(c), new Uint8Array(when.buffer)))
}

/**
 * Six digits both screens show, so you can see it is the same device. When
 * the asking device had to settle on its key it couldn't know the answer, and
 * the answer was given before the key was shown: nobody in between gets to
 * try keys until the number fits.
 */
export async function checkNumber(c: string, r: Bytes, answer: Bytes): Promise<string> {
  const digest = await sha256(joined(utf8(CHECK), fromBase64url(c), r, answer))
  return String(new DataView(digest.buffer).getUint32(0) % 1_000_000).padStart(6, '0')
}

/** 123 456 */
export const showNumber = (number: string): string => number.replace(/(.{3})(?=.)/g, '$1 ')

// ------------------------------------------------------------------- codes --

/** Letters and digits that can't be mistaken for one another. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
/** A code that links a device of your own, one that shares music with somebody else's, and one that signs a new device in. */
export type CodeKind = 'link' | 'visit' | 'login'
/** How long a code is says which kind it is. */
const LENGTHS: Record<CodeKind, number> = { link: 12, visit: 8, login: 10 }
const SALTS: Record<CodeKind, string> = { link: 'kultr/code/1', visit: 'kultr/visit-code/1', login: 'kultr/login-code/1' }

export function newCode(kind: CodeKind = 'link'): string {
  // 32 letters: five bits of each byte, every letter equally likely.
  return Array.from(randomBytes(LENGTHS[kind]), (byte) => CODE_ALPHABET[byte & 31]).join('')
}

/** K7QM-2XPD-9FTA, and K7QM2-XPD9F for one that signs in. */
export const showCode = (code: string): string => code.replace(code.length === LENGTHS.login ? /(.{5})(?=.)/g : /(.{4})(?=.)/g, '$1-')

/** What was typed or scanned, as a code, or null when it isn't one yet. */
export function readCode(typed: string): { kind: CodeKind; code: string } | null {
  // A QR code holds an address with the code at its end.
  const address = /(?:#konnekt=|^kultr:\/\/(?:konnekt|login)\/)([^&/?#]+)/i.exec(typed.trim())
  const code = (address ? address[1] : typed).toUpperCase().replace(/[\s-]/g, '')
  if (![...code].every((letter) => CODE_ALPHABET.includes(letter))) return null
  const kind = (Object.keys(LENGTHS) as CodeKind[]).find((one) => LENGTHS[one] === code.length)
  return kind ? { kind, code } : null
}

/** What a visit's QR code says: a phone's camera opens Kultr in the browser with it, Kultr's own scanner reads the code. */
export const addressOfCode = (code: string): string => `https://evropiani.com/KultrWeb/#konnekt=${code}`

/** What the QR code of a device that wants to be signed in says: a phone's camera opens Kultr with it. */
export const addressOfLoginCode = (code: string): string => `kultr://login/${code}`

/** The room a code opens and its key. Slow on purpose, so codes can't be tried out in bulk. */
export async function doorOfCode(code: string, kind: CodeKind = 'link'): Promise<{ room: string; linkKey: Bytes }> {
  const key = await crypto.subtle.importKey('raw', utf8(code), 'PBKDF2', false, ['deriveBits'])
  const salt = utf8(SALTS[kind])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 300_000 }, key, 512))
  return { room: toBase64url(bits.slice(0, 32)), linkKey: bits.slice(32) }
}
