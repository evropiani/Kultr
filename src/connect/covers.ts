import { create } from 'zustand'
import { isForeign, type Song } from '@/api/types'
import { artUrl } from '@/lib/artwork'
import { usePlayer } from '@/store/player'
import { sayTo, useDevices, type Device } from './center'
import { fromBase64url, toBase64url } from './crypto'
import type { Cover } from './protocol'
import { visits, type Visit } from './visits'

/**
 * Covers of songs from the other device of a visit. They are asked for
 * through the visit's room, small, one after the other, and once per album.
 */

const SIDE = 320
/** The messenger lets three messages a second through for long; the rest is for the player. */
const PAUSE_MS = 500
const ANSWER_MS = 6_000

/** What is here, by visit and album; null while there is none. */
export const useCovers = create<{ urls: Record<string, string | null> }>(() => ({ urls: {} }))

const keyOf = (song: Song): string => `${song.kultrVisit!.visit}/${song.kultrVisit!.album ?? song.kultrVisit!.id}`

const queue: Song[] = []
let asked: { key: string; id: string; timer: number } | null = null

/** The cover of a visitor's song, or '' for now: it is asked for, and the views draw again when it is here. */
export function visitCover(song: Song): string {
  const key = keyOf(song)
  const known = useCovers.getState().urls[key]
  if (known !== undefined) return known ?? ''
  if (asked?.key !== key && !queue.some((entry) => keyOf(entry) === key)) {
    queue.push(song)
    // Not while something is being drawn.
    window.setTimeout(next, 0)
  }
  return ''
}

function next(): void {
  if (asked) return
  const song = queue.shift()
  if (!song) return
  const { visit, id } = song.kultrVisit!
  const device = useDevices.getState().devices.find((entry) => entry.visit === visit)
  if (!device) {
    // Asked for again when it is drawn after the device has come back.
    window.setTimeout(next, PAUSE_MS)
    return
  }
  const key = keyOf(song)
  asked = { key, id, timer: window.setTimeout(() => keep(key, null), ANSWER_MS) }
  void sayTo(device, { k: 'art', id })
}

function keep(key: string, url: string | null): void {
  if (asked?.key === key) {
    window.clearTimeout(asked.timer)
    asked = null
    window.setTimeout(next, PAUSE_MS)
  }
  useCovers.setState((state) => ({ urls: { ...state.urls, [key]: url } }))
  // The player's views follow the queue: new copies of these songs make them look again.
  if (url) usePlayer.setState((state) => ({ queue: state.queue.map((song) => (song.kultrVisit && keyOf(song) === key ? { ...song } : song)) }))
}

export function heardCover(visit: Visit, message: Cover): void {
  if (!asked || asked.id !== message.id || !asked.key.startsWith(`${visit.id}/`)) return
  let url: string | null = null
  if (message.d) {
    try {
      url = URL.createObjectURL(new Blob([fromBase64url(message.d)], { type: 'image/jpeg' }))
    } catch {
      /* not a picture */
    }
  }
  keep(asked.key, url)
}

/** The other device wants a cover of one of this one's songs. */
export async function sendCover(visit: Visit, device: Device, id: string): Promise<void> {
  const song = visit.offered.get(id)
  const d = song && !isForeign(song) ? await small(artUrl(song, SIDE)).catch(() => undefined) : undefined
  if (visits.get(visit.id) === visit) void sayTo(device, { k: 'pic', id, ...(d ? { d } : {}) })
}

async function small(url: string): Promise<string | undefined> {
  if (!url) return undefined
  const response = await fetch(url, { credentials: 'omit' })
  if (!response.ok) return undefined
  const picture = await createImageBitmap(await response.blob())
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  return blob ? toBase64url(new Uint8Array(await blob.arrayBuffer())) : undefined
}

export function dropCovers(visit: string): void {
  const urls = { ...useCovers.getState().urls }
  for (const [key, url] of Object.entries(urls)) {
    if (!key.startsWith(`${visit}/`)) continue
    if (url) URL.revokeObjectURL(url)
    delete urls[key]
  }
  useCovers.setState({ urls })
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].kultrVisit?.visit === visit) queue.splice(i, 1)
}
