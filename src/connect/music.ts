import { refusedAnswer, maybeClient, type SubsonicClient } from '@/api/subsonic'
import { isForeign, type Song } from '@/api/types'
import { getOffline } from '@/db'
import { t } from '@/i18n'
import { isLocalId, localBlob } from '@/local/files'
import { getStoredFolder, readFromFolder } from '@/lib/filesystem'
import { isLocalProfile, useAuth } from '@/store/auth'
import { settings } from '@/store/settings'
import { saved, save, say, useDevices } from './center'
import { Giver, IncomingSong, Taker, type Signalled, type Source } from './direct'
import { refOf, visitRefOf, type SongRef } from './protocol'
import { addressFor, forgetAddress } from './stream'
import { rememberLinks, visits, type Visit } from './visits'

/**
 * How music gets to the other device of a visit, which isn't signed in to
 * this library. First choice: addresses on the server that work without a
 * login (Navidrome's share links), made for the queue that is sent over,
 * good for a day and taken back when the visit ends. When the server doesn't
 * allow them or can't be reached from there, and for music that is on this
 * device only, the song goes straight from here to there (direct.ts).
 */

// ----------------------------------------------------------------- sending --

/** Most servers and what is in front of them take an address this long: about 36 letters for each song. */
const IN_A_SHARE = 100
const LINK_LIFE_MS = 24 * 60 * 60_000
const LINKS_WAIT_MS = 10_000

/** `song` as a device on `visit` (null: one of the person's own) hears of it. It may ask for the ones it heard of. */
export function refFor(song: Song, visit: Visit | null): SongRef {
  if (!visit) return refOf(song)
  if (!isForeign(song)) visit.offered.set(song.id, song)
  return visitRefOf(song, visit.id)
}

/** Songs to be played over there, with addresses for the ones that can have one. */
export async function offerSongs(visit: Visit, songs: Song[]): Promise<{ songs: SongRef[]; b?: string }> {
  const refs = songs.map((song) => refFor(song, visit))
  const wanted = songs.filter((song) => !isForeign(song) && !isLocalId(song.id) && !song.kultrOffline).map((song) => song.id)
  const links = await Promise.race([
    linksFor(visit, [...new Set(wanted)]),
    new Promise<Map<string, string>>((resolve) => window.setTimeout(() => resolve(new Map()), LINKS_WAIT_MS)),
  ]).catch(() => new Map<string, string>())
  const first = links.values().next().value
  if (!first) return { songs: refs }
  const b = first.slice(0, first.lastIndexOf('/') + 1)
  return { b, songs: refs.map((ref) => (!ref.v && links.get(ref.id)?.startsWith(b) ? { ...ref, u: links.get(ref.id)!.slice(b.length) } : ref)) }
}

/** Addresses made so far, by visit and song, and until when they are good. */
const made = new WeakMap<Visit, Map<string, { url: string; until: number }>>()

async function linksFor(visit: Visit, ids: string[]): Promise<Map<string, string>> {
  const client = maybeClient()
  const profile = useAuth.getState().activeProfile()
  const out = new Map<string, string>()
  if (!client || !profile || isLocalProfile(profile)) return out
  const known = made.get(visit) ?? new Map<string, { url: string; until: number }>()
  made.set(visit, known)
  const missing: string[] = []
  for (const id of ids) {
    const link = known.get(`${profile.id}:${id}`)
    if (link && link.until > Date.now()) out.set(id, link.url)
    else missing.push(id)
  }
  const parts: string[][] = []
  for (let at = 0; at < missing.length; at += IN_A_SHARE) parts.push(missing.slice(at, at + IN_A_SHARE))
  await Promise.all(
    parts.map(async (part) => {
      try {
        const expires = Date.now() + LINK_LIFE_MS
        const share = await client.createShare(part, `Konnekt · ${visit.peer.name}`, expires)
        if (!share) return
        rememberLinks(visit, profile.id, [share.id])
        // The visit ended while the server was at it.
        if (visits.get(visit.id) !== visit) void tidyLinks()
        for (const [id, url] of await addressesIn(client, share.id)) {
          out.set(id, url)
          // Not to the last minute: a long queue plays on for a while.
          known.set(`${profile.id}:${id}`, { url, until: expires - LINK_LIFE_MS / 2 })
        }
      } catch (err) {
        console.info('[kultr] no share links from this server; the music goes directly', err)
      }
    }),
  )
  return out
}

/** The songs' own addresses in a share: Navidrome lists them as a playlist, and each says in its token which song it is. */
async function addressesIn(client: SubsonicClient, share: string): Promise<Map<string, string>> {
  const base = client.buildUrl('ping').replace(/\/rest\/ping.*$/, '')
  const response = await fetch(`${base}/share/${encodeURIComponent(share)}/m3u`, { credentials: 'omit' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const out = new Map<string, string>()
  for (const line of (await response.text()).split('\n')) {
    const address = line.trim()
    const token = /\/share\/s\/([\w-]+\.([\w-]+)\.[\w-]+)$/.exec(address)
    if (!token) continue
    const { id } = JSON.parse(atob(token[2].replace(/-/g, '+').replace(/_/g, '/'))) as { id?: string }
    if (id) out.set(id, `${publicBase(base, address.slice(0, token.index))}/share/s/${token[1]}`)
  }
  return out
}

/**
 * Where the other device finds the server: at the address the server gives
 * for sharing, unless that is one only this network knows (or plain http
 * where Kultr itself uses https), as with a proxy in front that isn't set up
 * for it. Then at the one Kultr uses.
 */
export function publicBase(mine: string, given: string): string {
  try {
    const [own, other] = [new URL(mine), new URL(given)]
    if (own.host === other.host) return mine
    return isPrivate(other.hostname) || (own.protocol === 'https:' && other.protocol === 'http:') ? mine : given
  } catch {
    return mine
  }
}

const isPrivate = (host: string): boolean =>
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[|0\.0\.0\.0)/.test(host) || !host.includes('.') || /\.(local|lan|home|internal)$/.test(host)

/** Takes back the share links of visits that are over, as far as the server in use made them. */
export async function tidyLinks(): Promise<void> {
  const client = maybeClient()
  const profile = useAuth.getState().activeProfile()
  const links = profile ? saved.oldLinks[profile.id] : undefined
  if (!client || !profile || !links?.length) return
  for (const id of [...links]) {
    try {
      await client.deleteShare(id)
    } catch (err) {
      // Not there any more is fine too; a server that is away gets another go later.
      if ((err as { name?: string }).name === 'NetworkError') return
    }
    saved.oldLinks[profile.id] = (saved.oldLinks[profile.id] ?? []).filter((entry) => entry !== id)
    if (!saved.oldLinks[profile.id].length) delete saved.oldLinks[profile.id]
    save()
  }
}

// ----------------------------------------------------------------- formats --

const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  alac: 'audio/mp4; codecs="alac"',
  flac: 'audio/flac',
  ogg: 'audio/ogg; codecs="vorbis"',
  oga: 'audio/ogg; codecs="vorbis"',
  opus: 'audio/ogg; codecs="opus"',
  wav: 'audio/wav',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  webm: 'audio/webm; codecs="opus"',
}

let playable: string[] | null = null

/** The kinds of file this browser plays. */
export function formats(): string[] {
  if (!playable) {
    const probe = document.createElement('audio')
    playable = Object.keys(TYPES).filter((suffix) => probe.canPlayType(TYPES[suffix]) !== '')
  }
  return playable
}

const plays = (suffix: string | undefined): boolean => !suffix || formats().includes(suffix.toLowerCase())

const fileType = (suffix: string): string => (TYPES[suffix] ?? 'application/octet-stream').split(';')[0]

// --------------------------------------------------------------- one visit --

/** Songs from the other device that are kept while they may still be played: the last, this and the next one. */
const KEPT = 3
const LINK_TEST_MS = 4_000
const BAD_FOR_MS = 5 * 60_000

export class VisitMusic {
  private readonly taker = new Taker((message) => this.signal(message))
  private readonly giver = new Giver(
    (message) => this.signal(message),
    (id, wanted) => this.give(id, wanted),
  )
  private songs: IncomingSong[] = []
  /** Servers that can't be reached from here, and until when that is believed. */
  private readonly away = new Map<string, number>()
  /** Links whose song this browser couldn't play. */
  private readonly useless = new Set<string>()

  constructor(private readonly visit: Visit) {}

  private signal(message: Signalled): void {
    const device = useDevices.getState().devices.find((entry) => entry.visit === this.visit.id)
    if (device) void say({ k: 'rtc', to: device.session, ...message }, device.connection, this.visit.me)
  }

  heard(message: Signalled): void {
    void (message.o ? this.giver.heard(message) : this.taker.heard(message)).catch((err) => console.warn('[kultr] could not connect directly', err))
  }

  close(): void {
    this.taker.close()
    this.giver.close()
    for (const song of this.songs) {
      forgetAddress(song)
      song.close()
    }
    this.songs = []
  }

  // -------------------------------------------------------------- hearing --

  /** Something the player can play for a song of the other device. */
  async source(song: Song): Promise<{ url: string; objectUrl: string | null }> {
    const from = song.kultrVisit!
    if (from.link && plays(song.suffix) && !this.useless.has(from.id) && (await this.linkWorks(from.link))) return { url: from.link, objectUrl: null }
    return addressFor(this.incoming(from.id))
  }

  private incoming(id: string): IncomingSong {
    let song = this.songs.find((entry) => entry.id === id && !entry.dead)
    if (!song) {
      song = new IncomingSong(this.taker, id, formats())
      this.songs.push(song)
      while (this.songs.length > KEPT) {
        const old = this.songs.shift()!
        forgetAddress(old)
        old.close()
      }
    }
    return song
  }

  /** The player got nowhere with a song's link: straight from the device then. False when that was tried already. */
  linkFailed(song: Song): boolean {
    const from = song.kultrVisit!
    if (!from.link || this.useless.has(from.id)) return false
    this.useless.add(from.id)
    return true
  }

  private async linkWorks(link: string): Promise<boolean> {
    const { origin, protocol, hostname } = new URL(link)
    // Browsers don't load plain http into a page that came over https.
    if (location.protocol === 'https:' && protocol === 'http:' && hostname !== 'localhost' && hostname !== '127.0.0.1') return false
    if ((this.away.get(origin) ?? 0) > Date.now()) return false
    const stop = new AbortController()
    const timer = window.setTimeout(() => stop.abort(), LINK_TEST_MS)
    try {
      const response = await fetch(link, { headers: { Range: 'bytes=0-1' }, credentials: 'omit', signal: stop.signal })
      const fine = response.ok && !/json|xml|html|text/i.test(response.headers.get('content-type') ?? '')
      void response.body?.cancel()
      return fine
    } catch {
      this.away.set(origin, Date.now() + BAD_FOR_MS)
      return false
    } finally {
      window.clearTimeout(timer)
    }
  }

  // --------------------------------------------------------------- giving --

  private lately: { key: string; source: Promise<Source | null> }[] = []

  /** A song the other device asks for: only one it has heard of from here. */
  private give(id: string, wanted: string[]): Promise<Source | null> {
    const song = this.visit.offered.get(id)
    if (!song) return Promise.resolve(null)
    const suffix = (visitRefOf(song, this.visit.id).sf ?? '').toLowerCase()
    const asIs = !suffix || !wanted.length || wanted.includes(suffix)
    const key = `${id}:${asIs}`
    const known = this.lately.find((entry) => entry.key === key)
    if (known) return known.source
    const source = openSong(song, suffix, asIs)
    this.lately = [...this.lately.slice(-1), { key, source }]
    source.catch(() => (this.lately = this.lately.filter((entry) => entry.source !== source)))
    return source
  }
}

const fromBlob = (blob: Blob, type: string): Source => ({
  size: blob.size,
  type,
  read: async (from) => blob.slice(from).stream().getReader(),
})

/** The file behind one of this device's songs, or the song as MP3 when the other end can't play the file (`asIs` false). */
async function openSong(song: Song, suffix: string, asIs: boolean): Promise<Source | null> {
  if (isLocalId(song.id)) return asIs ? fromBlob(await localBlob(song), fileType(suffix)) : null
  const offline = asIs ? await getOffline(song.id).catch(() => undefined) : undefined
  if (offline && !/json|xml|html/i.test(offline.contentType)) {
    const folder = offline.fileName ? await getStoredFolder().catch(() => null) : null
    const blob = offline.blob ?? (folder ? await readFromFolder(folder, offline.fileName!) : null)
    if (blob) return fromBlob(blob, offline.contentType || fileType(suffix))
  }
  const client = maybeClient()
  if (!client) return null
  const { preferredBitrate, preferredFormat } = settings()
  if (asIs && !preferredBitrate && !preferredFormat && song.size) {
    const url = client.streamUrl(song.id, { format: 'raw' })
    return {
      size: song.size,
      type: fileType(suffix),
      read: async (from) => {
        const response = await fetch(url, { credentials: 'omit', ...(from ? { headers: { Range: `bytes=${from}-` } } : {}) })
        const refused = response.ok && response.body && (from === 0 || response.status === 206) ? await refusedAnswer(response) : new Error(`HTTP ${response.status}`)
        if (refused) throw refused
        return response.body!.getReader()
      },
    }
  }
  // Converted by the server, whose size nobody knows before it is done.
  const converted = await fetch(client.streamUrl(song.id, { format: asIs && preferredFormat ? preferredFormat : 'mp3', maxBitRate: preferredBitrate || 320 }), { credentials: 'omit' })
  const refused = converted.ok ? await refusedAnswer(converted) : new Error(`HTTP ${converted.status}`)
  if (refused) throw refused
  const blob = await converted.blob()
  return fromBlob(blob, converted.headers.get('content-type') ?? 'audio/mpeg')
}

// -------------------------------------------------------------- for the player --

const ended = () => new Error(t('This song was on a device that isn’t connected any more.'))

/** Something the player can play for a song that came with a visit. */
export async function visitSource(song: Song): Promise<{ url: string; objectUrl: string | null }> {
  const visit = visits.get(song.kultrVisit!.visit)
  if (!visit) throw ended()
  try {
    return await visit.music.source(song)
  } catch (err) {
    const why = (err as Error).message
    if (visits.get(visit.id) !== visit) throw ended()
    if (why === 'unreachable') throw new Error(t('No way to %@ right now: its server can’t be reached from here, and neither can the device itself.', visit.peer.name))
    if (why === 'missing' || why === 'failed') throw new Error(t('%@ couldn’t send this song.', visit.peer.name))
    throw err
  }
}

/** Whether a visitor's song can be had right now, one way or the other. */
export async function reach(song: Song): Promise<boolean> {
  try {
    await visitSource(song).then(({ objectUrl }) => objectUrl && URL.revokeObjectURL(objectUrl))
    return true
  } catch (err) {
    console.info('[kultr] the music of the other device can’t be had', err)
    return false
  }
}

/** The player couldn't play a song by its link. True when it should try once more, another way. */
export const linkFailed = (song: Song): boolean => Boolean(song.kultrVisit && visits.get(song.kultrVisit.visit)?.music.linkFailed(song))
