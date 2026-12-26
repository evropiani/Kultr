// Lets the browser's player read a song that comes straight from another
// device (Konnekt): it asks for /…/konnekt-stream/<key> like for any file, and
// this passes on what the page has got of it. The song itself is in the page
// (src/connect/stream.ts); nothing is stored here.

self.addEventListener('install', () => {
  // On its own (the desktop app) it can start at once. As a part of the web
  // version's service worker it waits its turn like the rest of that.
  if (self.location.pathname.endsWith('/konnekt-sw.js')) self.skipWaiting()
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('message', (event) => {
  // "Are you there?", and a way to stay awake while a song comes in.
  if (event.data?.konnekt === 'there') event.ports[0]?.postMessage(true)
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  const key = url.origin === self.location.origin ? /\/konnekt-stream\/([\w-]+)$/.exec(url.pathname)?.[1] : null
  if (key) event.respondWith(song(event, key))
})

async function song(event, key) {
  const page = event.clientId ? await self.clients.get(event.clientId) : (await self.clients.matchAll({ type: 'window' }))[0]
  const ask = (question) =>
    new Promise((resolve) => {
      if (!page) return resolve(null)
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = (answer) => resolve(answer.data)
      page.postMessage({ ...question, key }, [port2])
    })
  const head = await ask({ konnekt: 'head' })
  if (!head) return new Response(null, { status: 404 })
  const range = /^bytes=(\d+)-(\d*)$/.exec(event.request.headers.get('range') ?? '')
  const from = range ? Number(range[1]) : 0
  const to = range && range[2] ? Math.min(Number(range[2]) + 1, head.size) : head.size
  const headers = { 'Content-Type': head.type || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
  if (from >= head.size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${head.size}` } })
  let at = from
  const reader = `${Date.now()}-${Math.random()}`
  const body = new ReadableStream(
    {
      async pull(controller) {
        if (at >= to) return controller.close()
        const part = await ask({ konnekt: 'part', reader, from: at, to })
        if (!part) return controller.error(new Error('gone'))
        at += part.byteLength
        controller.enqueue(new Uint8Array(part))
        if (at >= to) controller.close()
      },
      cancel() {
        page?.postMessage({ konnekt: 'stop', reader, key })
      },
    },
    { highWaterMark: 1 },
  )
  return new Response(body, {
    status: range ? 206 : 200,
    headers: { ...headers, 'Content-Length': String(to - from), ...(range ? { 'Content-Range': `bytes ${from}-${to - 1}/${head.size}` } : {}) },
  })
}
