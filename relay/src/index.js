/**
 * Kultr's messenger: how the Kultr apps of one person reach each other for
 * Konnekt.
 *
 * A room is a group of linked devices. The messenger passes what one device
 * sends to the others in its room, and that is all it does:
 *
 *  - Messages are encrypted on the devices (AES-256-GCM) with a key that
 *    never comes here, so they can't be read here. The messenger doesn't
 *    know what they are, and never gets a server address or a login.
 *  - Nothing is stored: a message goes to the devices connected right now,
 *    and is gone.
 *  - A room's name is 256 random bits, worked out on the devices. Knowing it
 *    is what lets a device in; without the key, being in gives nothing.
 *
 * Rooms sleep while nobody talks (WebSocket hibernation), so a device that
 * is only connected costs nothing. The protocol is in docs/KONNEKT.md.
 */
import { DurableObject } from 'cloudflare:workers'
import { BURST, MAX_MESSAGE, MAX_PEERS, PER_SECOND, STALE_MS } from './limits.js'

/** 32 bytes in base64url. */
const ROOM = /^\/v1\/room\/([A-Za-z0-9_-]{43})$/

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/') {
      return new Response("This is the messenger behind Konnekt, which connects Kultr on different devices. It passes locked messages between them and keeps nothing.\n", {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
    const room = ROOM.exec(url.pathname)?.[1]
    if (!room) return new Response('Not found\n', { status: 404 })
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('This address takes WebSocket connections\n', { status: 426, headers: { Upgrade: 'websocket' } })
    }
    if (env.CONNECTS) {
      const { success } = await env.CONNECTS.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })
      if (!success) return new Response('Too many connections; try again in a minute\n', { status: 429, headers: { 'Retry-After': '60' } })
    }
    // Only what the room needs: no address, no headers.
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch('https://room/', { headers: { Upgrade: 'websocket' } })
  },
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    // Answered without waking the room.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch() {
    this.makeSpace()
    const [client, server] = Object.values(new WebSocketPair())
    const id = randomId()
    this.ctx.acceptWebSocket(server, [id])
    server.serializeAttachment({ id, since: Date.now(), left: BURST, at: Date.now() })
    const others = this.others(id)
    server.send(JSON.stringify({ you: id, peers: others.map((peer) => peer.id) }))
    for (const peer of others) post(peer.socket, JSON.stringify({ joined: id }))
    return new Response(null, { status: 101, webSocket: client })
  }

  /** {"m": "…"} goes to everyone else in the room, {"m": "…", "to": "id"} to one of them. */
  webSocketMessage(socket, message) {
    const from = socket.deserializeAttachment()
    if (!from) return socket.close(1011, 'unknown')
    if (typeof message !== 'string' || message.length > MAX_MESSAGE) return this.drop(socket, from, 1009, 'too big')
    if (!this.allowed(socket, from)) return this.drop(socket, from, 1008, 'too many messages')
    let envelope
    try {
      envelope = JSON.parse(message)
    } catch {
      return this.drop(socket, from, 1007, 'not understood')
    }
    if (typeof envelope?.m !== 'string') return this.drop(socket, from, 1007, 'not understood')
    const text = JSON.stringify({ from: from.id, m: envelope.m })
    for (const peer of this.others(from.id)) {
      if (envelope.to === undefined || envelope.to === peer.id) post(peer.socket, text)
    }
  }

  webSocketClose(socket, code) {
    this.gone(socket)
    try {
      // 1005 and 1006 mean "no code was given" and can't be sent back.
      socket.close(code === 1005 || code === 1006 ? 1000 : code)
    } catch {
      /* closed already */
    }
  }

  webSocketError(socket) {
    this.gone(socket)
  }

  gone(socket) {
    const from = socket.deserializeAttachment()
    if (!from || from.gone) return
    socket.serializeAttachment({ ...from, gone: true })
    for (const peer of this.others(from.id)) post(peer.socket, JSON.stringify({ left: from.id }))
  }

  drop(socket, from, code, reason) {
    this.gone(socket)
    socket.close(code, reason)
  }

  others(id) {
    const peers = []
    for (const socket of this.ctx.getWebSockets()) {
      const peer = socket.deserializeAttachment()
      if (peer && !peer.gone && peer.id !== id) peers.push({ id: peer.id, since: peer.since, socket })
    }
    return peers
  }

  /** A bucket that empties with each message and fills again with time. */
  allowed(socket, from) {
    const now = Date.now()
    const left = Math.min(BURST, from.left + ((now - from.at) / 1000) * PER_SECOND) - 1
    socket.serializeAttachment({ ...from, left: Math.max(0, left), at: now })
    return left >= 0
  }

  /** Lets go of connections that died without saying so (a phone that iOS froze), then of the quietest. */
  makeSpace() {
    const now = Date.now()
    const peers = this.others('').map((peer) => ({
      ...peer,
      heard: Math.max(peer.since, this.ctx.getWebSocketAutoResponseTimestamp(peer.socket)?.getTime() ?? 0),
    }))
    peers.sort((a, b) => a.heard - b.heard)
    let count = peers.length
    for (const peer of peers) {
      if (now - peer.heard <= STALE_MS && count < MAX_PEERS) continue
      this.drop(peer.socket, peer.socket.deserializeAttachment(), 1001, 'making space')
      count--
    }
  }
}

function post(socket, text) {
  try {
    socket.send(text)
  } catch {
    /* closing; the close handler tells the others */
  }
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_')
}
