/**
 * Music straight from one device to the other, for when it can't be fetched
 * from a server: a WebRTC data channel, which finds a way between two
 * networks and is encrypted by itself. The two agree on it through their
 * visit's room.
 *
 * The device that wants to hear asks, over the channel:
 *   {"r":1,"id":"song","from":0,"f":["mp3","flac"]}    song `id` from byte `from`
 *   {"r":1,"stop":true}                                 no more of it
 * and the other one answers:
 *   {"r":1,"ok":true,"size":123,"type":"audio/mpeg"}    then binary messages: the
 *     number of the request (4 bytes, big-endian) and up to 16 KB of the file
 *   {"r":1,"end":true}
 *   {"r":1,"ok":false,"why":"missing"}
 */

/** An offer or an answer, on its way through the room. */
export interface Signalled {
  c: number
  o?: string
  a?: string
}

export interface Source {
  size: number
  type: string
  /** The file from byte `from` to its end, in pieces of any size. */
  read: (from: number) => Promise<ReadableStreamDefaultReader<Uint8Array>>
}

const ICE: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }
/** Finding out one's own addresses may take this long; what is known by then has to do. */
const GATHER_MS = 2_500
const CONNECT_MS = 12_000
const PIECE = 16 * 1024
const HIGH_WATER = 1024 * 1024

export const canConnect = (): boolean => typeof RTCPeerConnection !== 'undefined'

/** Everything the other end has to know in one message, rather than address by address. */
async function described(pc: RTCPeerConnection): Promise<string> {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, GATHER_MS)
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState !== 'complete') return
        window.clearTimeout(timer)
        resolve()
      })
    })
  }
  return pc.localDescription?.sdp ?? ''
}

// ------------------------------------------------------------ wanting it --

interface Request {
  head: (head: { size: number; type: string } | null, why?: string) => void
  piece: (bytes: Uint8Array) => void
  end: (whole: boolean) => void
}

/** The end that hears the music: asks for songs, and connects when it has to. */
export class Taker {
  private pc: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  private attempt = 0
  private opening: Promise<boolean> | null = null
  private count = 0
  private readonly requests = new Map<number, Request>()

  constructor(private readonly signal: (message: Signalled) => void) {}

  get isOpen(): boolean {
    return this.channel?.readyState === 'open'
  }

  connect(): Promise<boolean> {
    if (this.isOpen) return Promise.resolve(true)
    this.opening ??= this.open().finally(() => (this.opening = null))
    return this.opening
  }

  private async open(): Promise<boolean> {
    if (!canConnect()) return false
    this.close()
    const pc = new RTCPeerConnection(ICE)
    const channel = pc.createDataChannel('music')
    channel.binaryType = 'arraybuffer'
    this.pc = pc
    this.channel = channel
    this.attempt = 1 + Math.floor(Math.random() * 2_000_000_000)
    const opened = new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), CONNECT_MS)
      const done = (well: boolean) => {
        window.clearTimeout(timer)
        resolve(well)
      }
      channel.onopen = () => done(true)
      channel.onclose = () => {
        done(false)
        if (this.pc === pc) this.close()
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState !== 'failed') return
        done(false)
        if (this.pc === pc) this.close()
      }
    })
    channel.onmessage = (event) => this.read(event.data)
    await pc.setLocalDescription(await pc.createOffer())
    const sdp = await described(pc)
    if (this.pc !== pc) return false
    this.signal({ c: this.attempt, o: sdp })
    const well = await opened
    if (!well && this.pc === pc) this.close()
    return well
  }

  /** The answer to the offer. */
  async heard(message: Signalled): Promise<void> {
    if (!message.a || message.c !== this.attempt || this.pc?.signalingState !== 'have-local-offer') return
    await this.pc.setRemoteDescription({ type: 'answer', sdp: message.a })
  }

  /** Asks for a song from byte `from` on. The function that comes back stops it. */
  ask(id: string, from: number, formats: string[], request: Request): () => void {
    const r = ++this.count
    this.requests.set(r, request)
    this.channel?.send(JSON.stringify({ r, id, from, f: formats }))
    return () => {
      if (!this.requests.delete(r)) return
      if (this.isOpen) this.channel!.send(JSON.stringify({ r, stop: true }))
    }
  }

  private read(data: unknown): void {
    if (typeof data === 'string') {
      const answer = JSON.parse(data) as { r?: number; ok?: boolean; size?: number; type?: string; end?: boolean; why?: string }
      const request = this.requests.get(answer.r ?? 0)
      if (!request) return
      if (answer.end) {
        this.requests.delete(answer.r!)
        request.end(true)
      } else if (answer.ok && typeof answer.size === 'number') request.head({ size: answer.size, type: answer.type ?? '' })
      else {
        this.requests.delete(answer.r!)
        request.head(null, answer.why)
      }
      return
    }
    if (!(data instanceof ArrayBuffer) || data.byteLength < 4) return
    this.requests.get(new DataView(data).getUint32(0))?.piece(new Uint8Array(data, 4))
  }

  close(): void {
    const { pc, channel } = this
    this.pc = null
    this.channel = null
    if (channel) channel.onmessage = null
    pc?.close()
    const waiting = [...this.requests.values()]
    this.requests.clear()
    for (const request of waiting) request.end(false)
  }
}

// ------------------------------------------------------------- giving it --

/** The end that has the music: answers offers and sends what is asked for. */
export class Giver {
  private pc: RTCPeerConnection | null = null
  private readonly sending = new Map<number, { stopped: boolean }>()

  constructor(
    private readonly signal: (message: Signalled) => void,
    private readonly source: (id: string, formats: string[]) => Promise<Source | null>,
  ) {}

  async heard(message: Signalled): Promise<void> {
    if (!message.o || !canConnect()) return
    this.close()
    const pc = new RTCPeerConnection(ICE)
    this.pc = pc
    pc.ondatachannel = (event) => {
      const { channel } = event
      channel.binaryType = 'arraybuffer'
      channel.bufferedAmountLowThreshold = HIGH_WATER / 4
      channel.onmessage = (heard) => {
        if (typeof heard.data === 'string') void this.answer(channel, heard.data).catch((err) => console.warn('[kultr] could not send a song', err))
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.pc === pc) this.close()
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: message.o })
    await pc.setLocalDescription(await pc.createAnswer())
    const sdp = await described(pc)
    if (this.pc === pc) this.signal({ c: message.c, a: sdp })
  }

  private async answer(channel: RTCDataChannel, text: string): Promise<void> {
    const wanted = JSON.parse(text) as { r?: number; id?: string; from?: number; f?: string[]; stop?: boolean }
    const { r } = wanted
    if (typeof r !== 'number') return
    if (wanted.stop) {
      const under = this.sending.get(r)
      if (under) under.stopped = true
      return
    }
    if (typeof wanted.id !== 'string') return
    const job = { stopped: false }
    this.sending.set(r, job)
    const tell = (message: object) => {
      if (channel.readyState === 'open') channel.send(JSON.stringify({ r, ...message }))
    }
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    try {
      const source = await this.source(wanted.id, Array.isArray(wanted.f) ? wanted.f.map(String) : [])
      if (!source) return tell({ ok: false, why: 'missing' })
      const from = Math.min(source.size, Math.max(0, Math.floor(wanted.from ?? 0)))
      reader = await source.read(from)
      tell({ ok: true, size: source.size, type: source.type })
      for (;;) {
        const { done, value } = await reader.read()
        if (done || job.stopped || channel.readyState !== 'open') break
        for (let at = 0; at < value.length && !job.stopped; at += PIECE) {
          const part = value.subarray(at, at + PIECE)
          const message = new Uint8Array(4 + part.length)
          new DataView(message.buffer).setUint32(0, r)
          message.set(part, 4)
          await room(channel)
          if (channel.readyState !== 'open') break
          channel.send(message)
        }
      }
      if (!job.stopped) tell({ end: true })
    } catch (err) {
      tell({ ok: false, why: 'failed' })
      throw err
    } finally {
      this.sending.delete(r)
      void reader?.cancel().catch(() => {})
    }
  }

  close(): void {
    const { pc } = this
    this.pc = null
    for (const job of this.sending.values()) job.stopped = true
    this.sending.clear()
    pc?.close()
  }
}

/** Waits while more is on its way than the network takes. */
async function room(channel: RTCDataChannel): Promise<void> {
  while (channel.bufferedAmount > HIGH_WATER && channel.readyState === 'open') {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 1_000)
      channel.addEventListener(
        'bufferedamountlow',
        () => {
          window.clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
    })
  }
}

// ----------------------------------------------------- a song on its way --

/** How far ahead of what is arriving a listener may be before the song is asked for from there. */
const LEAP = 512 * 1024
const TRIES = 5
/** No song is larger than that, whatever the other end says. */
const LARGEST = 1024 ** 3

/** Someone reading a song; `off` once they have gone. */
export interface Reader {
  off: boolean
}

/**
 * A song coming in from the other device, kept in memory while it plays. It
 * is read like a file: whoever wants a part of it waits until it is there,
 * and a jump ahead is fetched from that place on.
 */
export class IncomingSong {
  size = 0
  type = ''
  private data: Uint8Array | null = null
  /** The parts that are here, as [from, to) in order. */
  private have: [number, number][] = []
  /** What is being fetched, and where its next bytes go. */
  private job: { at: number; stop: (() => void) | null } | null = null
  private waiting = new Set<() => void>()
  private broken: string | null = null
  private failed = 0
  private gone = false
  /** Who reads right now, the latest last: that one decides where to fetch from. */
  private readers: { from: number; reader: Reader }[] = []

  constructor(
    private readonly taker: Taker,
    readonly id: string,
    private readonly formats: string[],
  ) {}

  /** Waits for the song's size and type. Throws the reason when it can't be had. */
  async open(): Promise<void> {
    if (!this.size && !this.job) void this.fetch(0)
    while (!this.size) {
      if (this.broken) throw new Error(this.broken)
      if (this.gone) throw new Error('gone')
      await this.news()
    }
  }

  private news = () => new Promise<void>((resolve) => this.waiting.add(resolve))

  private tell(): void {
    const waiting = [...this.waiting]
    this.waiting.clear()
    for (const resolve of waiting) resolve()
  }

  private async fetch(from: number): Promise<void> {
    this.job?.stop?.()
    const job = { at: from, stop: null as (() => void) | null }
    this.job = job
    const connected = await this.taker.connect().catch(() => false)
    if (this.job !== job) return
    if (!connected) {
      this.fail('unreachable')
      return
    }
    job.stop = this.taker.ask(this.id, from, this.formats, {
      head: (head, why) => {
        if (this.job !== job) return
        if (!head || !(head.size > 0 && head.size <= LARGEST)) this.fail(why ?? 'failed')
        else if (!this.data) {
          this.size = head.size
          this.type = head.type
          this.data = new Uint8Array(head.size)
        }
        this.tell()
      },
      piece: (bytes) => {
        if (this.job === job) this.arrived(job, bytes)
      },
      end: (whole) => {
        if (this.job !== job) return
        this.job = null
        const next = this.gap()
        // Cut off: again from where it stopped, a few times.
        if (next !== null && (whole ? next !== from : ++this.failed < TRIES)) void this.fetch(next)
        else if (next !== null) this.fail('failed')
        this.tell()
      },
    })
  }

  private fail(why: string): void {
    this.job = null
    this.broken = why
    this.tell()
  }

  private arrived(job: { at: number }, bytes: Uint8Array): void {
    if (!this.data) return
    this.failed = 0
    const from = job.at
    const to = Math.min(this.size, from + bytes.length)
    this.data.set(bytes.subarray(0, to - from), from)
    job.at = to
    const joined: [number, number][] = []
    for (const part of [...this.have, [from, to] as [number, number]].sort((a, b) => a[0] - b[0])) {
      const last = joined[joined.length - 1]
      if (last && part[0] <= last[1]) last[1] = Math.max(last[1], part[1])
      else joined.push([part[0], part[1]])
    }
    this.have = joined
    this.tell()
    // What follows is here already: go on where something is missing.
    if (this.end(to) - to > LEAP / 4) {
      const next = this.gap()
      if (next !== null) void this.fetch(next)
      else {
        this.job?.stop?.()
        this.job = null
      }
    }
  }

  /** The next place something is missing, after where it is being read if there is one. */
  private gap(): number | null {
    if (!this.size) return 0
    const after = this.end(this.readers[this.readers.length - 1]?.from ?? 0)
    if (after < this.size) return after
    const start = this.end(0)
    return start < this.size ? start : null
  }

  /** How far the part that contains `from` reaches; `from` itself when nothing is there. */
  private end(from: number): number {
    return this.have.find(([a, b]) => a <= from && from < b)?.[1] ?? from
  }

  /** Not to be had, or let go of. */
  get dead(): boolean {
    return this.gone || (this.broken !== null && !this.job)
  }

  get whole(): boolean {
    return this.size > 0 && this.end(0) === this.size
  }

  /** At least one byte from `from` on, at most up to `to`. Waits for it. */
  async read(from: number, to: number, reader: Reader = { off: false }): Promise<Uint8Array> {
    const place = { from, reader }
    this.readers.push(place)
    let again = false
    try {
      for (;;) {
        if (this.gone || reader.off) throw new Error('gone')
        const end = Math.min(to, this.end(from))
        if (end > from && this.data) return this.data.subarray(from, end)
        this.readers = this.readers.filter((one) => !one.reader.off)
        if (this.broken && !this.job) {
          // One more go: the two may have found each other again.
          if (again) throw new Error(this.broken)
          again = true
          this.broken = null
          void this.fetch(from)
        } else if (this.readers[this.readers.length - 1] === place && (!this.job || from < this.job.at || from > this.job.at + LEAP)) void this.fetch(from)
        await this.news()
      }
    } finally {
      this.readers = this.readers.filter((one) => one !== place)
      // Someone else may have waited for a turn.
      if (this.readers.length) this.tell()
    }
  }

  /** A reader has gone; the others get their turn. */
  nudge(): void {
    this.tell()
  }

  /** All of it, once it is here. */
  async blob(): Promise<Blob> {
    await this.open()
    for (let at = 0; at < this.size; ) at += (await this.read(at, this.size)).length
    return new Blob([this.data!.slice()], { type: this.type })
  }

  close(): void {
    this.gone = true
    this.job?.stop?.()
    this.job = null
    this.data = null
    this.tell()
  }
}
