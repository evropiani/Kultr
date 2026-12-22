import type { Song } from '@/api/types'
import type { RepeatMode } from '@/store/player'

/**
 * What the devices tell each other. The full description, shared with Kultr
 * for iOS and Android, is in docs/PLAY-ON-DEVICE.md.
 */

export type DeviceOs = 'web' | 'desktop' | 'ios' | 'android'

/** A song as it travels: enough to find it in the other device's library, or to play it without. */
export interface SongRef {
  id: string
  /** Title, artist, album, seconds. */
  t: string
  a?: string
  al?: string
  d?: number
  /** Cover, album and artist ids, and the file's format. */
  c?: string
  ai?: string
  ri?: string
  sf?: string
  /** Internet radio: the stream's own address. */
  st?: string
  /** Added by Karousel. */
  k?: boolean
}

/** Every message has its kind, the sender's session and a number that only goes up. */
interface Base {
  s: string
  n: number
}

export interface Hello extends Base {
  k: 'hello'
  v: number
  id: string
  name: string
  os: DeviceOs
  /** The session's public key, for handing this device a new group secret. */
  pub: string
  /** `n`: found through the Navidrome account, so ids mean the same on both. */
  lib?: string
  /** Whoever hears this answers with their own hello and state. */
  ask?: boolean
}

export type RemotePlayback = 'playing' | 'paused' | 'loading' | 'idle'

export interface DeviceState extends Base {
  k: 'state'
  p: RemotePlayback
  /** Place in the queue, and how long that is. */
  i: number
  total: number
  /** Position and length in milliseconds. */
  pos: number
  dur: number
  /** 0 to 100, or absent when that device can't change it. */
  vol?: number
  shuffle: boolean
  karousel: boolean
  repeat: RepeatMode
  src: string
  /** Absent (or null) when nothing is loaded. */
  song?: SongRef | null
}

export interface QueueMessage extends Base {
  k: 'queue'
  /** Where in the whole queue `songs` begins. */
  from: number
  total: number
  i: number
  songs: SongRef[]
}

/** While on, the sender is told about every change to the queue. */
export interface Watch extends Base {
  k: 'watch'
  on: boolean
}

export type Order =
  | { do: 'play' | 'pause' | 'next' | 'previous' | 'mix' | 'shuffle' | 'repeat' | 'clear' }
  | { do: 'seek'; pos: number }
  | { do: 'volume'; vol: number }
  /** Places in the queue come with the song's id: when it has moved since, that song is looked for. */
  | { do: 'jump'; i: number; id: string }
  | { do: 'remove'; i: number; id: string }
  | { do: 'move'; i: number; id: string; dest: number }
  | { do: 'add'; songs: SongRef[]; at: 'next' | 'end' }
  /** Play these as if picked on that device: its shuffle applies. */
  | { do: 'start'; songs: SongRef[]; i: number; src: string }
  /** Take over a queue as it is, order, place and all. */
  | { do: 'load'; songs: SongRef[]; i: number; pos: number; play: boolean; src: string; repeat: RepeatMode }

export type Command = Base & {
  k: 'cmd'
  /** The session it is meant for, so an old one can never be played back. */
  to: string
  c: number
} & Order

export interface Done extends Base {
  k: 'done'
  to: string
  c: number
  ok: boolean
  /** Songs that device doesn't have. */
  missing?: number
  why?: 'blocked' | 'missing' | 'failed'
}

/** The group has a new secret (a device was removed): the box holds it, for one device. */
export interface MoveOn extends Base {
  k: 'moved'
  to: string
  pub: string
  box: string
}

/** This device was removed. */
export interface Removed extends Base {
  k: 'removed'
  to: string
}

export type GroupMessage = Hello | DeviceState | QueueMessage | Watch | Command | Done | MoveOn | Removed

/**
 * "May I come in?", in two steps: first only `c`, which settles the key
 * without showing it. Once a linked device has answered (`check`), again with
 * the key and what `c` was made from.
 */
export interface Ask extends Base {
  k: 'ask'
  id: string
  name: string
  os: DeviceOs
  /** Absent from Kultr up to 1.18, which can't be let in any more. */
  c?: string
  pub?: string
  /** The 16 random bytes in `c`. */
  r?: string
  /** The `t` of the answer. */
  t?: number
}
/** A linked device's answer to the first step. */
export interface Check extends Base {
  k: 'check'
  to: string
  c: string
  t: number
  /** 32 bytes only the group's devices can work out. */
  a: string
}
export interface Allow extends Base {
  k: 'allow'
  to: string
  c: string
  pub: string
  box: string
}
export interface Deny extends Base {
  k: 'deny'
  to: string
  c: string
}
export type LinkMessage = Ask | Check | Allow | Deny

export const PROTOCOL = 1

/** Songs that travel at once: what was played last and what is up next. */
export const WINDOW = 500
const BEFORE = 50

/** The part of a long queue around the current track. */
export function windowOf(total: number, index: number): { from: number; to: number } {
  if (total <= WINDOW) return { from: 0, to: total }
  const from = Math.max(0, Math.min(index - BEFORE, total - WINDOW))
  return { from, to: from + WINDOW }
}

export function refOf(song: Song): SongRef {
  const ref: SongRef = { id: song.id, t: song.title }
  if (song.artist) ref.a = song.artist
  if (song.album) ref.al = song.album
  if (song.duration) ref.d = song.duration
  if (song.coverArt) ref.c = song.coverArt
  if (song.albumId) ref.ai = song.albumId
  if (song.artistId) ref.ri = song.artistId
  if (song.suffix) ref.sf = song.suffix
  if (song.kultrStreamUrl) ref.st = song.kultrStreamUrl
  if (song.kultrKarousel) ref.k = true
  return ref
}

/** A song made from what travelled, for a library that doesn't have it (yet). */
export function songOf(ref: SongRef): Song {
  const song: Song = { id: ref.id, title: ref.t }
  if (ref.a) song.artist = ref.a
  if (ref.al) song.album = ref.al
  if (ref.d) song.duration = ref.d
  if (ref.c) song.coverArt = ref.c
  if (ref.ai) song.albumId = ref.ai
  if (ref.ri) song.artistId = ref.ri
  if (ref.sf) song.suffix = ref.sf
  if (ref.st) song.kultrStreamUrl = ref.st
  if (ref.k) song.kultrKarousel = true
  return song
}

const same = (value: string | undefined): string => (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const nameOf = (title: string | undefined, artist: string | undefined): string => `${same(title)}\n${same(artist)}`

/**
 * Finds the songs in this device's library. With `sameLibrary` (both signed
 * in to one Navidrome account) an id is enough, even for a song the copy
 * here hasn't heard of yet. Otherwise ids mean nothing by themselves: the
 * song has to have the same title, or is looked for by title and artist.
 * Null where this device doesn't have it.
 */
export function findSongs(
  refs: SongRef[],
  sameLibrary: boolean,
  byId: Map<string, Song>,
  everything: () => Promise<Song[]>,
): Promise<(Song | null)[]> {
  return (async () => {
    let byName: Map<string, Song[]> | null = null
    const found: (Song | null)[] = []
    for (const ref of refs) {
      const own = byId.get(ref.id)
      let song: Song | null = null
      if (ref.st) song = songOf(ref)
      else if (own && (sameLibrary || same(own.title) === same(ref.t))) song = own
      else if (sameLibrary) song = songOf(ref)
      else {
        if (!byName) {
          byName = new Map()
          for (const candidate of await everything()) {
            const name = nameOf(candidate.title, candidate.artist)
            byName.set(name, [...(byName.get(name) ?? []), candidate])
          }
        }
        // The same song can be on several albums: the same album first, then the closest length.
        const candidates = byName.get(nameOf(ref.t, ref.a)) ?? []
        const apart = (candidate: Song) => (same(candidate.album) === same(ref.al) ? 0 : 1000) + Math.abs((candidate.duration ?? 0) - (ref.d ?? 0))
        song = [...candidates].sort((a, b) => apart(a) - apart(b))[0] ?? null
      }
      found.push(song && ref.k ? { ...song, kultrKarousel: true } : song)
    }
    return found
  })()
}

/** Where the song with `id` is now: at `index` if it still is, else the nearest one with that id, else -1. */
export function placeOf(queue: { id: string }[], index: number, id: string): number {
  if (queue[index]?.id === id) return index
  let best = -1
  queue.forEach((song, i) => {
    if (song.id === id && (best < 0 || Math.abs(i - index) < Math.abs(best - index))) best = i
  })
  return best
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * A message as it came out of its lock, or null when it isn't one. Only
 * linked devices can make one, but a newer Kultr may say things this one
 * doesn't know.
 */
export function readMessage<T extends GroupMessage | LinkMessage>(value: unknown): T | null {
  const message = value as Record<string, unknown> | null
  if (!message || typeof message !== 'object' || !isText(message.k) || !isText(message.s) || !isNumber(message.n)) return null
  const has = (...names: string[]) => names.every((name) => isText(message[name]))
  const counts = (...names: string[]) => names.every((name) => isNumber(message[name]))
  const songs = () => Array.isArray(message.songs) && message.songs.length <= WINDOW && message.songs.every(isRef)
  const fine = ((): boolean => {
    switch (message.k) {
      case 'hello':
        return has('id', 'name', 'os', 'pub')
      case 'ask':
        // Without `c` it comes from an older Kultr; with `pub` it is the second step.
        if (!has('id', 'name', 'os')) return false
        if (message.c === undefined) return has('pub')
        return isKey(message.c, 43) && (message.pub === undefined || (isText(message.pub) && isKey(message.r, 22) && counts('t')))
      case 'check':
        return has('to') && isKey(message.c, 43) && isKey(message.a, 43) && counts('t')
      case 'state':
        return has('p', 'repeat', 'src') && counts('i', 'total', 'pos', 'dur') && (message.song == null || isRef(message.song))
      case 'queue':
        return counts('from', 'total', 'i') && songs()
      case 'watch':
        return typeof message.on === 'boolean'
      case 'done':
        return has('to') && counts('c') && typeof message.ok === 'boolean'
      case 'moved':
        return has('to', 'pub', 'box')
      case 'allow':
        return has('to', 'c', 'pub', 'box')
      case 'removed':
        return has('to')
      case 'deny':
        return has('to', 'c')
      case 'cmd':
        if (!has('to', 'do') || !counts('c')) return false
        switch (message.do) {
          case 'seek':
            return counts('pos')
          case 'volume':
            return counts('vol')
          case 'jump':
          case 'remove':
            return counts('i') && has('id')
          case 'move':
            return counts('i', 'dest') && has('id')
          case 'add':
            return has('at') && songs()
          case 'start':
            return counts('i') && has('src') && songs()
          case 'load':
            return counts('i', 'pos') && has('src', 'repeat') && songs()
          default:
            return true
        }
      default:
        return false
    }
  })()
  return fine ? (message as unknown as T) : null
}

/** Bytes as base64url, by how many letters they are. */
const isKey = (value: unknown, letters: number): boolean => typeof value === 'string' && value.length === letters && /^[A-Za-z0-9_-]+$/.test(value)

function isRef(value: unknown): value is SongRef {
  const ref = value as Record<string, unknown> | null
  return Boolean(ref && typeof ref === 'object' && isText(ref.id) && isText(ref.t))
}
