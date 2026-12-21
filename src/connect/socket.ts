/**
 * A connection to one room at the messenger (relay/), kept up while it is
 * wanted: it comes back by itself after a dropout, slower each time while
 * the messenger can't be reached.
 */

export const MESSENGER: string = typeof __KULTR_MESSENGER__ === 'string' ? __KULTR_MESSENGER__ : ''

const PING_MS = 45_000
const PONG_MS = 10_000
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 5 * 60_000

export interface LineEvents {
  /** Connected, also after a dropout. `others` are the connections already in the room. */
  open: (others: string[]) => void
  message: (from: string, message: string) => void
  joined?: (connection: string) => void
  left?: (connection: string) => void
  /** Dropped, or couldn't connect; it keeps trying. */
  down?: () => void
}

export class Line {
  private socket: WebSocket | null = null
  private wanted = true
  private wait = FIRST_WAIT_MS
  private retryTimer = 0
  private pingTimer = 0
  private pongTimer = 0

  constructor(
    readonly room: string,
    private readonly events: LineEvents,
  ) {
    this.connect()
    window.addEventListener('online', this.now)
    document.addEventListener('visibilitychange', this.onVisible)
  }

  get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN
  }

  /** Passes `message` on to everyone else in the room, or to one connection. False when not connected. */
  send(message: string, to?: string): boolean {
    if (!this.isOpen) return false
    this.socket!.send(JSON.stringify(to ? { to, m: message } : { m: message }))
    return true
  }

  close(): void {
    this.wanted = false
    window.removeEventListener('online', this.now)
    document.removeEventListener('visibilitychange', this.onVisible)
    this.forget(true)
  }

  /** Tries again at once instead of waiting its turn. */
  private now = (): void => {
    if (!this.wanted || this.socket) return
    this.wait = FIRST_WAIT_MS
    this.connect()
  }

  /** A computer that slept comes back with a connection that only looks alive. */
  private onVisible = (): void => {
    if (document.visibilityState !== 'visible') return
    if (this.isOpen) this.ping()
    else this.now()
  }

  private connect(): void {
    window.clearTimeout(this.retryTimer)
    let socket: WebSocket
    try {
      socket = new WebSocket(`${MESSENGER}/v1/room/${this.room}`)
    } catch {
      this.dropped()
      return
    }
    this.socket = socket
    socket.onmessage = (event) => {
      if (socket !== this.socket || typeof event.data !== 'string') return
      if (event.data === 'pong') {
        window.clearTimeout(this.pongTimer)
        return
      }
      this.read(event.data)
    }
    socket.onclose = () => {
      if (socket === this.socket) this.dropped()
    }
  }

  private read(data: string): void {
    let news: { you?: string; peers?: string[]; joined?: string; left?: string; from?: string; m?: string }
    try {
      news = JSON.parse(data)
    } catch {
      return
    }
    if (news.you) {
      this.wait = FIRST_WAIT_MS
      window.clearInterval(this.pingTimer)
      this.pingTimer = window.setInterval(() => this.ping(), PING_MS)
      this.events.open(news.peers ?? [])
    } else if (news.from && typeof news.m === 'string') this.events.message(news.from, news.m)
    else if (news.joined) this.events.joined?.(news.joined)
    else if (news.left) this.events.left?.(news.left)
  }

  private ping(): void {
    if (!this.isOpen) return
    this.socket!.send('ping')
    window.clearTimeout(this.pongTimer)
    this.pongTimer = window.setTimeout(() => this.dropped(), PONG_MS)
  }

  private dropped(): void {
    this.forget(true)
    if (!this.wanted) return
    this.events.down?.()
    // Not all at the same moment after the messenger was away.
    const pause = this.wait * (0.75 + Math.random() / 2)
    this.wait = Math.min(LONGEST_WAIT_MS, this.wait * 2)
    this.retryTimer = window.setTimeout(() => this.connect(), pause)
  }

  private forget(closing: boolean): void {
    const socket = this.socket
    this.socket = null
    window.clearTimeout(this.retryTimer)
    window.clearInterval(this.pingTimer)
    window.clearTimeout(this.pongTimer)
    if (!socket) return
    socket.onmessage = null
    socket.onclose = null
    if (closing) socket.close()
  }
}
