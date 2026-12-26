import type { IncomingSong, Reader } from './direct'

/**
 * Songs that come straight from another device, as an address the browser's
 * player can read while they are still on their way. A service worker
 * (public/konnekt-sw.js) answers for that address with what is asked of it
 * here. Where there is none (a private window, say), the song is played once
 * all of it has arrived.
 */

const songs = new Map<string, IncomingSong>()
const readers = new Map<string, Reader>()
let listening = false
let pulse = 0

const PART = 256 * 1024

function listen(): void {
  if (listening) return
  listening = true
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ konnekt?: string; key?: string; reader?: string; from?: number; to?: number }>) => {
    const { konnekt, key = '', reader: name = '', from = 0, to = 0 } = event.data ?? {}
    const song = songs.get(key)
    const port = event.ports[0]
    if (konnekt === 'head') port.postMessage(song ? { size: song.size, type: song.type } : null)
    else if (konnekt === 'part') {
      const reader = readers.get(name) ?? { off: false }
      readers.set(name, reader)
      if (!song) return port.postMessage(null)
      song.read(from, Math.min(to, from + PART), reader).then(
        (bytes) => {
          const copy = bytes.slice().buffer
          port.postMessage(copy, [copy])
        },
        () => {
          readers.delete(name)
          port.postMessage(null)
        },
      )
    } else if (konnekt === 'stop') {
      const reader = readers.get(name)
      if (reader) reader.off = true
      readers.delete(name)
      song?.nudge()
    }
  })
}

/** Whether the service worker in charge of this page is one that knows this. */
function answers(worker: ServiceWorker | null): Promise<boolean> {
  if (!worker) return Promise.resolve(false)
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const timer = window.setTimeout(() => resolve(false), 1_000)
    port1.onmessage = () => {
      window.clearTimeout(timer)
      resolve(true)
    }
    worker.postMessage({ konnekt: 'there' }, [port2])
  })
}

let helper: Promise<boolean> | null = null

async function findHelper(): Promise<boolean> {
  const workers = navigator.serviceWorker
  if (!workers) return false
  try {
    if (await answers(workers.controller)) return true
    // The web version brings its own; the desktop app has none, so this one comes alone.
    if (!(await workers.getRegistration())) await workers.register(`${import.meta.env.BASE_URL}konnekt-sw.js`, { scope: import.meta.env.BASE_URL })
    if (!workers.controller) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 3_000)
        workers.addEventListener(
          'controllerchange',
          () => {
            window.clearTimeout(timer)
            resolve()
          },
          { once: true },
        )
      })
    }
    return await answers(workers.controller)
  } catch {
    return false
  }
}

/** An address the player can read `song` from. Its `objectUrl` has to be let go of after use. */
export async function addressFor(song: IncomingSong): Promise<{ url: string; objectUrl: string | null }> {
  await song.open()
  if (!song.whole) {
    helper ??= findHelper()
    if (await helper) {
      listen()
      const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      songs.set(key, song)
      // Browsers put a service worker that seems idle to sleep, songs and all.
      pulse ||= window.setInterval(() => {
        if (songs.size) navigator.serviceWorker.controller?.postMessage({ konnekt: 'there' })
      }, 15_000)
      return { url: `${import.meta.env.BASE_URL}konnekt-stream/${key}`, objectUrl: null }
    }
    helper = null
  }
  const objectUrl = URL.createObjectURL(await song.blob())
  return { url: objectUrl, objectUrl }
}

/** The addresses of `song` are dead from here on. */
export function forgetAddress(song: IncomingSong): void {
  for (const [key, entry] of songs) if (entry === song) songs.delete(key)
}
