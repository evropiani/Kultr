import { create } from 'zustand'
import { maybeClient, NetworkError, type SubsonicClient } from '@/api/subsonic'
import type { Song } from '@/api/types'
import { allSongs, getSongs } from '@/db'
import { isLocalProfile, useAuth, type ServerProfile } from '@/store/auth'
import { shuffleModeOf, usePlayer, playbackTime, type RepeatMode, type ShuffleMode } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useToast } from '@/store/ui'
import { t } from '@/i18n'
import {
  boxFor,
  canEncrypt,
  checkAnswer,
  checkNumber,
  commitment,
  fromBase64url,
  linkOfCode,
  Lock,
  newCode,
  newKeyPair,
  openBox,
  randomBytes,
  roomOf,
  toBase64url,
  type Bytes,
  type KeyPair,
} from './crypto'
import { Doorkeeper, stepAt, timely, WAITING } from './door'
import {
  findSongs,
  placeOf,
  PROTOCOL,
  readMessage,
  refOf,
  songOf,
  windowOf,
  type Allow,
  type Ask,
  type Check,
  type Command,
  type Deny,
  type DeviceOs,
  type DeviceState,
  type Done,
  type GroupMessage,
  type Hello,
  type LinkMessage,
  type Order,
  type QueueMessage,
  type SongRef,
} from './protocol'
import { remote, type RemotePlayer } from './remote'
import { findLinks, writeLink, type ServerLink } from './serverLink'
import { Line } from './socket'

/**
 * Play on device: this Kultr, the others linked with it, and what they do
 * for each other. Every Kultr is both ends at once: it plays what another
 * one asks for, and can be the remote control for another.
 *
 * How it works is in docs/PLAY-ON-DEVICE.md.
 */

export type Phase =
  | 'off'
  /** This page isn't on HTTPS, so the browser won't encrypt. */
  | 'insecure'
  /** Another tab of this browser has it. */
  | 'elsewhere'
  | 'connecting'
  /** Waiting for a linked device to let this one in. */
  | 'asking'
  /** Let in, says a device: the person has to say whether that was them. */
  | 'confirming'
  | 'denied'
  /** Music on this computer only, and no device linked yet. */
  | 'unlinked'
  | 'offline'
  | 'ready'

export interface Device {
  id: string
  name: string
  os: DeviceOs
  /** Its connection at the messenger. */
  connection: string
  session: string
  pub: string
  /** Signed in to the same Navidrome account, so ids mean the same there. */
  sameLibrary: boolean
  state: DeviceState | null
}

export interface JoinRequest {
  /** Which question this is: a device that asks twice is two of them. */
  c: string
  id: string
  name: string
  os: DeviceOs
  number: string
}

interface Known {
  id: string
  name: string
  os: DeviceOs
}

interface Group {
  secret: string
  link: string
  /** Found through the Navidrome account rather than with a code. */
  account: boolean
}

interface Saved {
  id: string
  name: string
  enabled: boolean
  groups: Record<string, Group>
  known: Record<string, Known[]>
}

interface DevicesState {
  enabled: boolean
  id: string
  name: string
  phase: Phase
  /** What this device shows while it waits to be let in. */
  number: string | null
  /** Whether anyone is there to let it in. */
  company: boolean
  /** Someone is there, but it doesn't answer: an older Kultr. */
  unanswered: boolean
  devices: Device[]
  /** Devices linked at some time, connected now or not. */
  known: Known[]
  requests: JoinRequest[]
  code: string | null
  /** The device this Kultr is the remote control for. */
  controlling: string | null
  volume: number | null
  karousel: boolean
  /** A device the music is moving to right now. */
  busy: string | null
  sheetOpen: boolean
}

const SAVE_KEY = 'kultr.devices'
const ANSWER_MS = 2_500
/** Orders that start music wait for it to load. */
const ORDER_MS = 8_000
const LOAD_MS = 25_000
const GRACE_MS = 15_000

// ------------------------------------------------------------------ saved --

const desktop = (): { platform?: string; hostname?: string } | null =>
  (window as unknown as { kultrDesktop?: { platform?: string; hostname?: string } }).kultrDesktop ?? null

const thisOs = (): DeviceOs => (desktop() ? 'desktop' : 'web')

/** "Firefox on Windows", or the computer's own name in the desktop app. */
function defaultName(): string {
  const agent = navigator.userAgent
  const system = /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent)
      ? 'iPad'
      : /Android/.test(agent)
        ? 'Android'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Mac OS X/.test(agent)
            ? 'Mac'
            : /CrOS/.test(agent)
              ? 'ChromeOS'
              : 'Linux'
  if (desktop()) return desktop()?.hostname || system
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Kultr'
  return `${browser} · ${system}`
}

function readSaved(): Saved {
  const fresh: Saved = { id: toBase64url(randomBytes(12)), name: '', enabled: false, groups: {}, known: {} }
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Partial<Saved> | null
    return saved?.id ? { ...fresh, ...saved } : fresh
  } catch {
    return fresh
  }
}

const saved = readSaved()

function save(): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(saved))
  } catch {
    /* private mode: linked until the tab closes */
  }
}

export const useDevices = create<DevicesState>(() => ({
  enabled: saved.enabled,
  id: saved.id,
  name: saved.name || defaultName(),
  phase: 'off',
  number: null,
  company: false,
  unanswered: false,
  devices: [],
  known: [],
  requests: [],
  code: null,
  controlling: null,
  volume: null,
  karousel: false,
  busy: null,
  sheetOpen: false,
}))

const show = useDevices.setState
const now = useDevices.getState
const toast = (message: string, kind: 'info' | 'success' | 'warning' | 'error' = 'info') => useToast.getState().show(message, kind)

// ------------------------------------------------------------- connection --

/** Goes up with every start and stop, so what was under way for an old one can tell. */
let turn = 0
let profile: ServerProfile | null = null
let line: Line | null = null
let retry = 0
let releaseTab: (() => void) | null = null

/** What this device is in the group: a new one for every connection. */
interface Me {
  session: string
  count: number
  keys: KeyPair
  lock: Lock
  link: Lock
  /** The last number heard from each session, so nothing counts twice. */
  heard: Map<string, number>
}
let me: Me | null = null
let group: Group | null = null

/** Sealing and opening take a moment; one after the other keeps the order. */
let outbox: Promise<unknown> = Promise.resolve()
let inbox: Promise<unknown> = Promise.resolve()

/** Without the envelope's own parts, which `say` fills in. */
type Unsent<T> = T extends unknown ? Omit<T, 's' | 'n'> : never

function say(message: Unsent<GroupMessage>, to?: string): void {
  const sender = me
  const through = line
  if (!sender || !through) return
  outbox = outbox
    .then(async () => {
      const sealed = await sender.lock.seal({ ...message, s: sender.session, n: ++sender.count })
      if (sender === me) through.send(sealed, to)
    })
    .catch((err) => console.warn('[kultr] could not send to the other devices', err))
}

/** A library that was removed takes its links along. */
function forgetOldProfiles(profiles: ServerProfile[]): void {
  const gone = Object.keys(saved.groups).filter((id) => !profiles.some((entry) => entry.id === id))
  if (!gone.length) return
  for (const id of gone) {
    delete saved.groups[id]
    delete saved.known[id]
  }
  save()
}

/** Starts, stops or starts over, to match the switch and the library in use. */
export function refreshConnection(): void {
  const auth = useAuth.getState()
  forgetOldProfiles(auth.profiles)
  const wanted = saved.enabled && auth.status === 'connected' ? auth.activeProfile() : null
  if (wanted?.id === profile?.id && (wanted !== null) === (now().phase !== 'off')) return
  stop()
  profile = wanted
  if (wanted) void start()
}

function stop(): void {
  turn++
  window.clearTimeout(retry)
  if (remote.player) letGo()
  hideCode()
  line?.close()
  line = null
  me = null
  group = null
  offered = null
  watchers.clear()
  releaseTab?.()
  releaseTab = null
  show({ phase: 'off', number: null, company: false, unanswered: false, devices: [], known: [], requests: [], busy: null })
}

/** Two tabs of one browser would be one device twice: the first one has it, the next takes over when it closes. */
async function takeTab(mine: number): Promise<boolean> {
  if (!navigator.locks) return true
  const got = await new Promise<boolean>((resolve) => {
    void navigator.locks.request('kultr.devices', { ifAvailable: true }, (lock) => {
      if (!lock || mine !== turn) {
        resolve(Boolean(lock))
        return
      }
      return new Promise<void>((release) => {
        releaseTab = release
        resolve(true)
      })
    })
  })
  if (got) return mine === turn
  if (mine !== turn) return false
  show({ phase: 'elsewhere' })
  await new Promise<void>((resolve) => {
    void navigator.locks.request('kultr.devices', () => {
      if (mine !== turn) {
        resolve()
        return
      }
      return new Promise<void>((release) => {
        releaseTab = release
        resolve()
      })
    })
  })
  return mine === turn
}

async function start(): Promise<void> {
  const mine = turn
  if (!canEncrypt()) {
    show({ phase: 'insecure' })
    return
  }
  show({ phase: 'connecting' })
  if (!(await takeTab(mine))) return
  show({ phase: 'connecting' })
  await find(mine)
}

/** Works out which group this device is in, or has to ask. */
async function find(mine: number): Promise<void> {
  const here = profile
  if (!here || mine !== turn) return
  const own = saved.groups[here.id]
  show({ known: saved.known[here.id] ?? [] })
  // Linked with a code: the account has nothing to do with it.
  if (own && !own.account) return meet(own, mine)
  if (isLocalProfile(here)) {
    show({ phase: 'unlinked' })
    return
  }
  const client = maybeClient()
  if (!client) return
  let links: ServerLink[]
  try {
    links = await findLinks(client)
  } catch (err) {
    if (mine !== turn) return
    // The server is away: a device that is linked already doesn't need it.
    if (own) await meet(own, mine)
    else {
      show({ phase: 'offline' })
      retry = window.setTimeout(() => void find(mine), err instanceof NetworkError ? 20_000 : 120_000)
    }
    return
  }
  if (mine !== turn) return
  const link = links[0]
  const ownRoom = own ? await roomOf(fromBase64url(own.secret)) : null
  if (mine !== turn) return
  if (!link) {
    // The first device of this account, or someone deleted the link.
    await found(client, own ?? newGroup(), mine)
  } else if (own && link.room === ownRoom) {
    await meet({ ...own, link: toBase64url(link.linkKey) }, mine)
  } else {
    // Not linked, or the others moved on without this one.
    await ask(link.room, link.linkKey, true, mine)
  }
}

const newGroup = (): Group => ({ secret: toBase64url(randomBytes(32)), link: toBase64url(randomBytes(32)), account: true })

async function found(client: SubsonicClient, mineToMake: Group, mine: number): Promise<void> {
  const made: Group = { ...mineToMake, account: true }
  const room = await roomOf(fromBase64url(made.secret))
  try {
    await writeLink(client, room, fromBase64url(made.link))
    // Two devices can do this at the same moment; the older link counts.
    const links = await findLinks(client)
    if (mine !== turn) return
    if (links[0] && links[0].room !== room) {
      const extra = links.find((entry) => entry.room === room)
      if (extra) await client.deletePlaylist(extra.playlistId)
      if (mine === turn) await ask(links[0].room, links[0].linkKey, true, mine)
      return
    }
  } catch (err) {
    if (mine !== turn) return
    console.warn('[kultr] could not write the device link', err)
    show({ phase: 'offline' })
    retry = window.setTimeout(() => void find(mine), 60_000)
    return
  }
  if (mine === turn) await meet(made, mine)
}

/** Joins the group's room as one of its devices. */
async function meet(with_: Group, mine: number): Promise<void> {
  if (!profile) return
  group = with_
  saved.groups[profile.id] = with_
  save()
  const secret = fromBase64url(with_.secret)
  const [lock, room, keys] = await Promise.all([Lock.group(secret), roomOf(secret), newKeyPair()])
  const link = await Lock.link(room, fromBase64url(with_.link))
  if (mine !== turn) return
  line?.close()
  closeRequests([...doors.keys()])
  show({ phase: 'connecting', number: null, unanswered: false, devices: [], requests: [] })
  line = new Line(room, {
    open: () => {
      // A new session each time: what was said to the last one is void.
      me = { session: toBase64url(randomBytes(9)), count: 0, keys, lock, link, heard: new Map() }
      watchers.clear()
      watching = false
      show({ phase: 'ready' })
      lookAround()
      shareState(true)
    },
    message: (from, sealed) => {
      inbox = inbox.then(() => receive(from, sealed)).catch((err) => console.warn('[kultr] a message from another device failed', err))
    },
    left: (connection) => {
      watchers.delete(connection)
      forgetRequests(connection)
      gone(connection)
    },
    down: () => {
      if (now().phase === 'ready') show({ phase: 'offline' })
    },
  })
}

function greet(askBack: boolean, to?: string): void {
  if (!me) return
  say({ k: 'hello', v: PROTOCOL, id: saved.id, name: now().name, os: thisOs(), pub: me.keys.pub, lib: group?.account ? 'n' : '', ...(askBack ? { ask: true } : {}) }, to)
}

/** Asks who is there, and lets go of those who don't answer: a phone iOS froze still looks connected. */
export function lookAround(): void {
  if (now().phase !== 'ready') return
  const before = new Map(now().devices.map((device) => [device.id, device.session]))
  const look = ++looks
  greet(true)
  window.setTimeout(() => {
    for (const [id, session] of before) {
      const device = now().devices.find((entry) => entry.id === id)
      if (device && device.session === session && (answered.get(id) ?? 0) < look) gone(device.connection)
    }
  }, ANSWER_MS)
}
/** How often this device has looked around, and the last look each device answered. */
let looks = 0
const answered = new Map<string, number>()

async function receive(from: string, sealed: string): Promise<void> {
  const reader = me
  if (!reader) return
  if (reader.link.fits(sealed)) {
    const message = readMessage<LinkMessage>(await reader.link.open(sealed))
    if (message && reader === me) await heardAtTheDoor(from, message, { line: line!, lock: reader.link, keeper })
    return
  }
  const message = readMessage<GroupMessage>(await reader.lock.open(sealed))
  if (!message || reader !== me) return
  if (message.n <= (reader.heard.get(message.s) ?? 0)) return
  reader.heard.set(message.s, message.n)

  if (message.k === 'hello') {
    if (message.id === saved.id) return
    heardHello(from, message)
    if (message.ask) {
      greet(false, from)
      shareState(true, from)
    }
    return
  }
  const device = now().devices.find((entry) => entry.connection === from && entry.session === message.s)
  if (!device) return
  switch (message.k) {
    case 'state':
      patchDevice(device.id, { state: message })
      if (now().controlling === device.id) heardState(message)
      break
    case 'queue':
      if (now().controlling === device.id) await heardQueue(message, device)
      break
    case 'watch':
      if (message.on) {
        watchers.add(from)
        shareQueue(from)
        shareState(true, from)
      } else watchers.delete(from)
      break
    case 'cmd':
      if (message.to === reader.session) void obey(message, device)
      break
    case 'done':
      if (message.to === reader.session) {
        orders.get(message.c)?.(message)
        orders.delete(message.c)
      }
      break
    case 'moved':
      if (message.to === saved.id) await moveOn(message.pub, message.box, reader)
      break
    case 'removed':
      if (message.to === saved.id) wasRemoved()
      break
  }
}

function patchDevice(id: string, patch: Partial<Device>): void {
  show((state) => ({ devices: state.devices.map((device) => (device.id === id ? { ...device, ...patch } : device)) }))
}

function heardHello(connection: string, hello: Hello): void {
  answered.set(hello.id, looks)
  const old = now().devices.find((device) => device.id === hello.id)
  const device: Device = {
    id: hello.id,
    name: hello.name.slice(0, 60),
    os: hello.os,
    connection,
    session: hello.s,
    pub: hello.pub,
    sameLibrary: hello.lib === 'n' && Boolean(group?.account),
    state: old?.session === hello.s ? old.state : null,
  }
  show((state) => ({
    devices: [...state.devices.filter((entry) => entry.id !== device.id), device].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  }))
  remember({ id: device.id, name: device.name, os: device.os })
  // Back after a dropout, while this Kultr is its remote control.
  if (now().controlling === device.id && (!watching || old?.session !== hello.s)) {
    window.clearTimeout(graceTimer)
    watching = true
    say({ k: 'watch', on: true }, connection)
  }
}

function remember(device: Known): void {
  if (!profile) return
  const list = saved.known[profile.id] ?? []
  const old = list.find((entry) => entry.id === device.id)
  if (old && old.name === device.name) return
  saved.known[profile.id] = [...list.filter((entry) => entry.id !== device.id), device]
  save()
  show({ known: saved.known[profile.id] })
}

let graceTimer = 0

/** Off the list. One that was only slow to answer still hears of changes. */
function gone(connection: string): void {
  const device = now().devices.find((entry) => entry.connection === connection)
  if (!device) return
  show((state) => ({ devices: state.devices.filter((entry) => entry.connection !== connection) }))
  if (now().controlling !== device.id) return
  // It may only have changed networks.
  window.clearTimeout(graceTimer)
  graceTimer = window.setTimeout(() => {
    if (now().controlling !== device.id || now().devices.some((entry) => entry.id === device.id)) return
    letGo()
    toast(t('%@ can’t be reached any more.', device.name), 'warning')
  }, GRACE_MS)
}

// ------------------------------------------------------------ being let in --

/** Where asking happens: the group's own room, or the one a code opened. */
interface Door {
  line: Line
  lock: Lock
  keeper: Doorkeeper
}
/** Counts the questions in the group's own room, across reconnects. */
const keeper = new Doorkeeper()

/** How long a device that is there may take to answer before this one says so. */
const SILENT_MS = 8_000

/** Asks the devices in `room` to let this one in. */
async function ask(room: string, linkKey: Bytes, account: boolean, mine: number): Promise<void> {
  const [lock, keys] = await Promise.all([Lock.link(room, linkKey), newKeyPair()])
  const r = randomBytes(16)
  const c = await commitment(keys.pub, r)
  if (mine !== turn) return
  line?.close()
  me = null
  group = null
  show({ phase: 'asking', number: null, company: false, unanswered: false, devices: [], requests: [] })
  const session = toBase64url(randomBytes(9))
  let count = 0
  let checked: { t: number; a: Bytes; at: number } | null = null
  let silent = 0
  const knock = async () => {
    // The answer only counts for a while. A new question brings a new number.
    if (checked && Date.now() - checked.at > 9 * 60_000) {
      if (mine === turn && now().phase === 'asking') void ask(room, linkKey, account, mine)
      return
    }
    const base = { k: 'ask' as const, s: session, n: ++count, id: saved.id, name: now().name, os: thisOs(), c }
    const message: Ask = checked ? { ...base, pub: keys.pub, r: toBase64url(r), t: checked.t } : base
    const sealed = await lock.seal(message)
    if (mine !== turn || through !== line || now().phase !== 'asking') return
    through.send(sealed)
    window.clearTimeout(silent)
    if (!checked) {
      silent = window.setTimeout(() => {
        if (mine === turn && through === line && !checked && now().company) show({ unanswered: true })
      }, SILENT_MS)
    }
  }
  const through: Line = new Line(room, {
    open: (others) => {
      show({ company: others.length > 0 })
      void knock()
    },
    // Someone opened Kultr on another device: it hasn't heard the question.
    joined: () => {
      show({ company: true })
      void knock()
    },
    message: (_from, sealed) => {
      inbox = inbox
        .then(async () => {
          const message = readMessage<LinkMessage>(await lock.open(sealed))
          if (!message || mine !== turn || through !== line || now().phase !== 'asking') return
          if (message.k === 'ask' || message.to !== saved.id || message.c !== c) return
          if (message.k === 'check') {
            // The first answer counts: another one can't change the number.
            if (checked) return
            checked = { t: message.t, a: fromBase64url(message.a), at: Date.now() }
            show({ number: await checkNumber(c, r, checked.a), unanswered: false })
            await knock()
            return
          }
          if (message.k === 'deny') {
            show({ phase: 'denied' })
            return
          }
          // Nobody can have compared a number that wasn't shown yet.
          if (!checked) return
          const given = (await openBox(saved.id, keys, message.pub, message.box)) as { s?: unknown; p?: unknown }
          if (typeof given.s !== 'string' || typeof given.p !== 'string') return
          const secret = fromBase64url(given.s)
          // The number came from this group, and nobody in between.
          if (toBase64url(await checkAnswer(secret, c, checked.t)) !== toBase64url(checked.a)) return
          // Only the account's own devices know the secret this room is made from.
          if (account && (await roomOf(secret)) !== room) return
          if (mine !== turn) return
          const joining: Group = { secret: given.s, link: given.p, account }
          if (!account) {
            // Whoever has the code is the device that showed it.
            await meet(joining, mine)
            linked()
            return
          }
          // Everyone who can change the account's playlists could have led this
          // device to a group of their own. Only the person knows better.
          offered = { group: joining, turn: mine }
          line?.close()
          line = null
          show({ phase: 'confirming' })
        })
        .catch((err) => console.warn('[kultr] could not be let in', err))
    },
  })
  line = through
}

let offered: { group: Group; turn: number } | null = null

const linked = () => toast(t('This device is linked. Your devices are under “Play on device”.'), 'success')

/** The answer to "Did you just allow this device?" */
export async function confirmLink(yes: boolean): Promise<void> {
  const waiting = offered
  offered = null
  if (!waiting || waiting.turn !== turn || now().phase !== 'confirming') return
  if (!yes) {
    show({ phase: 'denied' })
    toast(t('Not linked. If none of your devices asked you, someone else can get into your Navidrome account: change its password.'), 'warning')
    return
  }
  await meet(waiting.group, waiting.turn)
  linked()
}

/** Who waits to be let in, by question. */
const doors = new Map<string, { door: Door; id: string; pub: string; from: string }>()
/** Questions that were refused aren't shown again. */
const refused = new Set<string>()
let oldKultrAt = -Infinity

function forgetRequests(connection: string): void {
  const left = [...doors].filter(([, waiting]) => waiting.from === connection).map(([c]) => c)
  if (left.length) closeRequests(left)
}

function closeRequests(questions: string[]): void {
  for (const c of questions) doors.delete(c)
  show((state) => ({ requests: state.requests.filter((request) => !questions.includes(request.c)) }))
}

async function heardAtTheDoor(from: string, message: LinkMessage, door: Door): Promise<void> {
  if (message.k === 'check') return
  if (message.k !== 'ask') {
    // Answered on another device.
    if (doors.get(message.c)?.id === message.to) closeRequests([message.c])
    return
  }
  if (message.id === saved.id || !group) return
  const { c } = message
  if (!c) {
    // Up to 1.18, a device in between could have made the numbers match.
    if (performance.now() - oldKultrAt > 10 * 60_000) toast(t('“%@” wants to be linked for “Play on device”, but its Kultr is too old. Update it first.', message.name.slice(0, 60)), 'warning')
    oldKultrAt = performance.now()
    return
  }
  if (refused.has(c) || !door.keeper.hears(c, Date.now())) return
  const secret = fromBase64url(group.secret)
  if (!message.pub) {
    const step = stepAt(Date.now())
    const check: Check = { k: 'check', s: toBase64url(randomBytes(9)), n: 1, to: message.id, c, t: step, a: toBase64url(await checkAnswer(secret, c, step)) }
    door.line.send(await door.lock.seal(check), from)
    return
  }
  const r = fromBase64url(message.r!)
  if (!timely(message.t!, Date.now()) || (await commitment(message.pub, r)) !== c) return
  const number = await checkNumber(c, r, await checkAnswer(secret, c, message.t!))
  // One for each connection, and none that pushes another off the screen.
  const before = [...doors].filter(([other, waiting]) => other !== c && waiting.from === from).map(([other]) => other)
  if (before.length) closeRequests(before)
  if (!doors.has(c) && doors.size >= WAITING) return
  doors.set(c, { door, id: message.id, pub: message.pub, from })
  show((state) => {
    const request: JoinRequest = { c, id: message.id, name: message.name.slice(0, 60), os: message.os, number }
    const known = state.requests.some((entry) => entry.c === c)
    return { requests: known ? state.requests.map((entry) => (entry.c === c ? request : entry)) : [...state.requests, request] }
  })
}

/** The answer to "Allow this device?" */
export async function answer(c: string, allow: boolean): Promise<void> {
  const waiting = doors.get(c)
  closeRequests([c])
  if (!waiting || !group) return
  const base = { s: toBase64url(randomBytes(9)), n: 1, to: waiting.id, c }
  if (!allow) {
    refused.add(c)
    waiting.door.line.send(await waiting.door.lock.seal({ ...base, k: 'deny' } satisfies Deny))
    return
  }
  const box = await boxFor(waiting.id, waiting.pub, { s: group.secret, p: group.link })
  waiting.door.line.send(await waiting.door.lock.seal({ ...base, k: 'allow', ...box } satisfies Allow))
  // The code has done its work. Through the account, the other end asks back.
  if (waiting.door.line === codeLine) hideCode()
  else toast(t('Now confirm it on the other device.'))
}

// ------------------------------------------------------------------- codes --

let codeLine: Line | null = null
let codeTimer = 0

/** Shows a code another device can type in to be linked with this one. */
export async function showCode(): Promise<void> {
  const mine = turn
  hideCode()
  if (!profile) return
  // Music on this computer has no account to meet through: the first code makes the group.
  if (!group) await meet({ ...newGroup(), account: false }, mine)
  if (mine !== turn) return
  const code = newCode()
  show({ code })
  const { room, linkKey } = await linkOfCode(code)
  const lock = await Lock.link(room, linkKey)
  if (mine !== turn || now().code !== code) return
  const codeKeeper = new Doorkeeper()
  const through: Line = new Line(room, {
    open: () => {},
    message: (from, sealed) => {
      inbox = inbox
        .then(async () => {
          const message = readMessage<LinkMessage>(await lock.open(sealed))
          if (message && through === codeLine) await heardAtTheDoor(from, message, { line: through, lock, keeper: codeKeeper })
        })
        .catch(() => {})
    },
    left: forgetRequests,
  })
  codeLine = through
  codeTimer = window.setTimeout(hideCode, 10 * 60_000)
}

export function hideCode(): void {
  window.clearTimeout(codeTimer)
  const old = codeLine
  codeLine = null
  // An answer may still be on its way through it.
  if (old) window.setTimeout(() => old.close(), 3_000)
  if (now().code) show({ code: null })
}

/** Asks the device that shows `code` to link this one. */
export async function enterCode(code: string): Promise<void> {
  if (!profile) return
  const mine = ++turn
  window.clearTimeout(retry)
  if (remote.player) letGo()
  hideCode()
  show({ phase: 'connecting' })
  const { room, linkKey } = await linkOfCode(code)
  if (mine === turn) await ask(room, linkKey, false, mine)
}

// ------------------------------------------------------------- the switch --

export function setEnabled(enabled: boolean): void {
  saved.enabled = enabled
  save()
  show({ enabled })
  refreshConnection()
}

export function rename(name: string): void {
  saved.name = name.trim().slice(0, 60)
  save()
  show({ name: saved.name || defaultName() })
  greet(false)
}

/** From "waiting to be let in" or "not allowed": asks again, or goes back to the group it had. */
export function askAgain(): void {
  const mine = ++turn
  window.clearTimeout(retry)
  line?.close()
  line = null
  show({ phase: 'connecting' })
  void find(mine)
}

/** Nobody left to let this device in: a new group that begins with it. The others have to ask from now on. */
export async function startOver(): Promise<void> {
  const client = maybeClient()
  if (!client || !profile || isLocalProfile(profile)) return
  const mine = ++turn
  line?.close()
  line = null
  show({ phase: 'connecting' })
  try {
    for (const link of await findLinks(client)) await client.deletePlaylist(link.playlistId)
  } catch {
    if (mine === turn) show({ phase: 'offline' })
    retry = window.setTimeout(() => void find(mine), 20_000)
    return
  }
  saved.known[profile.id] = []
  if (mine === turn) await found(client, newGroup(), mine)
}

/**
 * Removes a device. The group gets a new secret, which every other device
 * that is connected is handed in a box only it can open; the removed one is
 * left with the old one. Devices that are off right now have to ask again.
 *
 * The link in the account changes first: while it still leads to the old
 * room, the removed device would find its way back to whoever comes there.
 */
export async function removeDevice(id: string): Promise<void> {
  if (!profile || !group || !me) return
  const here = profile
  const was = group
  const mine = turn
  const next: Group = { ...newGroup(), account: was.account }
  if (next.account) {
    try {
      const client = maybeClient()
      if (!client) throw new Error('not signed in')
      const links = await findLinks(client)
      await writeLink(client, await roomOf(fromBase64url(next.secret)), fromBase64url(next.link), links[0]?.playlistId)
    } catch (err) {
      console.warn('[kultr] could not update the device link', err)
      toast(t('Your server couldn’t be reached, so the device wasn’t removed. Try again when it answers.'), 'error')
      return
    }
  }
  // Kept at once: from here on nobody else has the new secret.
  saved.groups[here.id] = next
  save()
  // Another library was picked meanwhile, or the switch turned off.
  if (mine !== turn || group !== was) return
  if (now().controlling === id) letGo()
  const others = now().devices
  for (const device of others) {
    if (device.id === id) say({ k: 'removed', to: id }, device.connection)
    else say({ k: 'moved', to: device.id, ...(await boxFor(device.id, device.pub, { s: next.secret, p: next.link })) }, device.connection)
  }
  await outbox
  const then = ++turn
  const kept = new Set(others.map((device) => device.id))
  saved.known[here.id] = (saved.known[here.id] ?? []).filter((device) => device.id !== id && kept.has(device.id))
  show({ known: saved.known[here.id], phase: 'connecting' })
  await meet(next, then)
}

async function moveOn(pub: string, box: string, was: Me): Promise<void> {
  const given = (await openBox(saved.id, was.keys, pub, box)) as { s?: unknown; p?: unknown }
  if (typeof given.s !== 'string' || typeof given.p !== 'string' || was !== me || !group || !profile) return
  // Whoever moved along says hello there; the others aren't linked any more.
  saved.known[profile.id] = []
  const mine = ++turn
  show({ known: [] })
  await meet({ secret: given.s, link: given.p, account: group.account }, mine)
}

function wasRemoved(): void {
  if (profile) {
    delete saved.groups[profile.id]
    delete saved.known[profile.id]
  }
  setEnabled(false)
  toast(t('This device was removed from “Play on device”.'), 'warning')
}

// ----------------------------------------------- playing for other devices --

/** Connections that show this device's queue and want to hear of changes. */
const watchers = new Set<string>()

const toMs = (seconds: number): number => Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000))

/** What this device itself is doing. As a remote control, its own music is paused and out of sight. */
function ownState(): Unsent<DeviceState> {
  const player = aside ?? usePlayer.getState()
  const settings = useSettings.getState()
  const song = player.queue[player.index] ?? null
  const playing = aside ? 'paused' : usePlayer.getState().playback
  return {
    k: 'state',
    p: !song ? 'idle' : playing === 'playing' || playing === 'loading' ? playing : 'paused',
    i: player.index,
    total: player.queue.length,
    pos: toMs(aside ? aside.position : playbackTime()),
    dur: toMs((aside ? 0 : usePlayer.getState().duration) || song?.duration || 0),
    vol: Math.round((settings.muted ? 0 : settings.volume) * 100),
    shuffle: player.shuffle,
    karousel: settings.injektAutoQueue,
    repeat: player.repeat,
    src: player.source,
    song: song ? refOf(song) : null,
  }
}

let shared: { signature: string; pos: number; at: number } | null = null
let shareTimer = 0

const signatureOf = (state: Unsent<DeviceState>): string =>
  JSON.stringify([state.p, state.i, state.total, state.vol, state.shuffle, state.karousel, state.repeat, state.src, state.song?.id, Math.round(state.dur / 1000)])

/** Tells the others what is playing here, when that changed or `always`. */
function shareState(always: boolean, to?: string): void {
  if (!me) return
  const state = ownState()
  if (!always && shared) {
    // The others run the clock themselves; only a jump is news.
    const expected = shared.pos + (state.p === 'playing' ? performance.now() - shared.at : 0)
    if (signatureOf(state) === shared.signature && Math.abs(expected - state.pos) < 1_500) return
  }
  if (!to) shared = { signature: signatureOf(state), pos: state.pos, at: performance.now() }
  say(state, to)
}

function shareSoon(): void {
  if (shareTimer || !me) return
  shareTimer = window.setTimeout(() => {
    shareTimer = 0
    shareState(false)
  }, 150)
}

let queueTimer = 0

function shareQueue(to?: string): void {
  const player = aside ?? usePlayer.getState()
  const { from, to: end } = windowOf(player.queue.length, player.index)
  const message: Unsent<QueueMessage> = { k: 'queue', from, total: player.queue.length, i: player.index, songs: player.queue.slice(from, end).map(refOf) }
  for (const watcher of to ? [to] : watchers) say(message, watcher)
}

function shareQueueSoon(): void {
  if (queueTimer || !watchers.size) return
  queueTimer = window.setTimeout(() => {
    queueTimer = 0
    shareQueue()
  }, 200)
}

/** Whether the browser would refuse to make a sound: nobody has touched this page yet. */
const silenced = (): boolean => thisOs() === 'web' && navigator.userActivation?.hasBeenActive === false

async function obey(command: Command, from: Device): Promise<void> {
  const finish = (result: Pick<Done, 'ok' | 'missing' | 'why'>) => say({ k: 'done', to: command.s, c: command.c, ...result }, from.connection)
  // Two devices can't be each other's remote control: this one plays now.
  if (remote.player) letGo()
  try {
    const player = usePlayer.getState()
    const starts = command.do === 'play' || command.do === 'start' || (command.do === 'load' && command.play)
    if (starts && silenced()) {
      toast(t('%@ wants to play here. Click anywhere in Kultr once, then try again there.', from.name), 'warning')
      finish({ ok: false, why: 'blocked' })
      return
    }
    switch (command.do) {
      case 'play':
        if (player.playback !== 'playing' && player.playback !== 'loading') await player.toggle()
        break
      case 'pause':
        if (player.playback === 'playing' || player.playback === 'loading') await player.toggle()
        break
      case 'next':
        await player.next(true)
        break
      case 'previous':
        await player.previous()
        break
      case 'mix':
        if (!(await player.mixNow())) await player.next(true)
        break
      case 'seek':
        player.seek(command.pos / 1000)
        break
      case 'volume':
        player.setVolume(Math.min(1, Math.max(0, command.vol / 100)))
        break
      case 'shuffle':
        player.cycleShuffle()
        break
      case 'repeat':
        player.cycleRepeat()
        break
      case 'clear':
        player.clearQueue()
        break
      case 'jump':
      case 'remove':
      case 'move': {
        const place = placeOf(player.queue, command.i, command.id)
        if (place < 0) break
        if (command.do === 'jump') await player.jumpTo(place)
        else if (command.do === 'remove') player.removeAt(place)
        else player.move(place, Math.min(player.queue.length - 1, Math.max(0, command.dest)))
        break
      }
      case 'add':
      case 'start':
      case 'load': {
        const all = await toSongs(command.songs, from.sameLibrary)
        const songs = all.filter((song): song is Song => song !== null)
        const missing = all.length - songs.length
        if (!songs.length) {
          finish({ ok: false, missing, why: 'missing' })
          return
        }
        if (command.do === 'add') {
          player.enqueue(songs, command.at)
          finish({ ok: true, missing })
          return
        }
        // The song asked for, or the next one after it that is here.
        const wanted = all.slice(0, command.i).filter(Boolean).length
        const index = Math.min(wanted, songs.length - 1)
        const here = Boolean(all[command.i])
        if (command.do === 'start') await player.playNow(songs, index, command.src)
        else
          await player.takeOver({
            songs,
            index,
            position: here ? command.pos / 1000 : 0,
            play: command.play,
            source: command.src,
            repeat: command.repeat,
          })
        const after = usePlayer.getState().playback
        const sounds = after === 'playing' || after === 'loading' || (command.do === 'load' && !command.play)
        if (sounds && command.do === 'load') toast(t('%@ moved its music here.', from.name))
        finish(sounds ? { ok: true, missing } : { ok: false, missing, why: after === 'paused' ? 'blocked' : 'failed' })
        return
      }
    }
    finish({ ok: true })
  } catch (err) {
    console.warn('[kultr] could not do what another device asked', err)
    finish({ ok: false, why: 'failed' })
  } finally {
    shareSoon()
  }
}

/** The songs in this library; null for the ones it doesn't have. */
async function toSongs(refs: SongRef[], sameLibrary: boolean): Promise<(Song | null)[]> {
  const have = await getSongs(refs.map((ref) => ref.id)).catch(() => [] as Song[])
  return findSongs(refs, sameLibrary, new Map(have.filter(Boolean).map((song) => [song.id, song])), allSongs)
}

// ---------------------------------------------- being the remote control --

/** This device's own music, put aside while another one's is shown. */
interface Aside {
  queue: Song[]
  unshuffled: Song[] | null
  index: number
  position: number
  shuffle: boolean
  repeat: RepeatMode
  source: string
  station: ReturnType<typeof usePlayer.getState>['station']
}
let aside: Aside | null = null

/** The controlled device's queue as shown here: where it begins in the whole one, and which songs are only names here. */
let shownFrom = 0
/** The songs' ids over there, which in another library aren't the ones here. Null until that device sent its queue. */
let shownIds: string[] | null = null
/** Whether the controlled device knows that its queue is on screen here. */
let watching = false
let unplayable = new Set<Song>()
let clock = { pos: 0, at: 0, runs: false, dur: 0 }
let clockTimer = 0

const orders = new Map<number, (done: Done) => void>()
let orderCount = 0

function order(device: Device, what: Order): Promise<Pick<Done, 'ok' | 'missing' | 'why'>> {
  return new Promise((resolve) => {
    const c = ++orderCount
    const timer = window.setTimeout(
      () => {
        orders.delete(c)
        resolve({ ok: false, why: 'failed' })
      },
      what.do === 'start' || what.do === 'load' ? LOAD_MS : ORDER_MS,
    )
    orders.set(c, (done) => {
      window.clearTimeout(timer)
      resolve(done)
    })
    say({ k: 'cmd', to: device.session, c, ...what }, device.connection)
  })
}

const controlled = (): Device | undefined => now().devices.find((device) => device.id === now().controlling)

/** Tells the controlled device to do something, and the person when it couldn't. */
function tell(what: Order): void {
  const device = controlled()
  if (!device || now().phase !== 'ready') {
    toast(t('%@ can’t be reached right now.', now().known.find((entry) => entry.id === now().controlling)?.name ?? t('That device')), 'warning')
    return
  }
  void order(device, what).then((done) => report(device, done))
}

function report(device: Device, done: Pick<Done, 'ok' | 'missing' | 'why'>): boolean {
  if (done.ok) {
    if (done.missing) toast(t('Songs that aren’t on %@ were left out: %@.', device.name, done.missing))
    return true
  }
  if (done.why === 'blocked') toast(t('%@ has to be clicked once before it may play. Then try again.', device.name), 'warning')
  else if (done.why === 'missing') toast(t('%@ doesn’t have this music.', device.name), 'warning')
  else toast(t('%@ didn’t answer.', device.name), 'warning')
  return false
}

const clockNow = (): number => {
  const pos = clock.pos + (clock.runs ? performance.now() - clock.at : 0)
  return (clock.dur ? Math.min(pos, clock.dur) : pos) / 1000
}

const setClock = (pos: number, runs: boolean, dur = clock.dur): void => {
  clock = { pos, at: performance.now(), runs, dur }
}

/** Sliders say many things a second; the last one is the one that counts. */
function lately(send: (value: number) => void): (value: number) => void {
  let timer = 0
  let latest = 0
  return (value) => {
    latest = value
    if (timer) return
    timer = window.setTimeout(() => {
      timer = 0
      send(latest)
    }, 200)
  }
}
const seekLately = lately((pos) => tell({ do: 'seek', pos }))
const volumeLately = lately((vol) => tell({ do: 'volume', vol }))
/** After moving a slider here, what that device said before it heard is ignored for a moment. */
let volumeHeldUntil = 0

const idAt = (index: number): string => (shownIds ? shownIds[index] : usePlayer.getState().queue[index]?.id) ?? ''

const asRemote: RemotePlayer = {
  time: clockNow,
  toggle() {
    const playing = usePlayer.getState().playback === 'playing'
    setClock(clockNow() * 1000, !playing)
    usePlayer.setState({ playback: playing ? 'paused' : 'playing' })
    tell({ do: playing ? 'pause' : 'play' })
  },
  next: () => tell({ do: 'next' }),
  previous: () => tell({ do: 'previous' }),
  mix: () => tell({ do: 'mix' }),
  seek(seconds) {
    setClock(toMs(seconds), clock.runs)
    usePlayer.setState({ currentTime: seconds })
    seekLately(toMs(seconds))
  },
  volume: () => (now().volume ?? 0) / 100,
  setVolume(volume) {
    const vol = Math.round(Math.min(1, Math.max(0, volume)) * 100)
    volumeHeldUntil = performance.now() + 1_000
    show({ volume: vol })
    volumeLately(vol)
  },
  cycleShuffle() {
    tell({ do: 'shuffle' })
    const next: Record<ShuffleMode, ShuffleMode> = { off: 'shuffle', shuffle: 'karousel', karousel: 'off' }
    return next[shuffleModeOf(usePlayer.getState().shuffle, now().karousel)]
  },
  cycleRepeat: () => tell({ do: 'repeat' }),
  jumpTo: (index) => tell({ do: 'jump', i: shownFrom + index, id: idAt(index) }),
  removeAt: (index) => tell({ do: 'remove', i: shownFrom + index, id: idAt(index) }),
  move: (from, to) => tell({ do: 'move', i: shownFrom + from, id: idAt(from), dest: shownFrom + to }),
  clear: () => tell({ do: 'clear' }),
  start(songs, index, source) {
    const { from, to } = windowOf(songs.length, index)
    tell({ do: 'start', songs: songs.slice(from, to).map(refOf), i: index - from, src: source })
  },
  add: (songs, position) => tell({ do: 'add', songs: songs.slice(0, 500).map(refOf), at: position }),
}

function heardState(state: DeviceState): void {
  setClock(state.pos, state.p === 'playing', state.dur)
  if (performance.now() > volumeHeldUntil) show({ volume: state.vol ?? null })
  show({ karousel: state.karousel })
  const index = state.i - shownFrom
  usePlayer.setState({
    playback: state.p,
    // The queue comes in its own message; until it does, the old one stays.
    ...(state.song && idAt(index) === state.song.id ? { index } : {}),
    currentTime: state.pos / 1000,
    duration: state.dur / 1000,
    shuffle: state.shuffle,
    repeat: state.repeat,
    source: state.src,
  })
}

async function heardQueue(message: QueueMessage, device: Device): Promise<void> {
  const songs = await toSongs(message.songs, device.sameLibrary)
  if (now().controlling !== device.id) return
  unplayable = new Set()
  const queue = songs.map((song, i) => {
    if (song) return song
    // Not in this library: shown by name, without a cover it couldn't load.
    const stranger: Song = { ...songOf(message.songs[i]), coverArt: undefined, albumId: undefined, artistId: undefined }
    unplayable.add(stranger)
    return stranger
  })
  shownFrom = message.from
  shownIds = message.songs.map((song) => song.id)
  usePlayer.setState({ queue, unshuffled: null, index: message.i - message.from })
}

/**
 * Shows `device`'s music here instead of this device's own. `first` is where
 * the queue on screen begins in that device's, when it was just moved there;
 * otherwise the screen starts with the song that plays there.
 */
function takeControl(device: Device, first: number | null): void {
  if (!remote.player) {
    const player = usePlayer.getState()
    aside = {
      queue: player.queue,
      unshuffled: player.unshuffled,
      index: player.index,
      position: playbackTime(),
      shuffle: player.shuffle,
      repeat: player.repeat,
      source: player.source,
      station: player.station,
    }
    if (player.playback === 'playing' || player.playback === 'loading') void player.toggle()
    remote.player = asRemote
  } else {
    const before = controlled()
    if (before) say({ k: 'watch', on: false }, before.connection)
  }
  window.clearTimeout(graceTimer)
  unplayable = new Set()
  volumeHeldUntil = 0
  show({ controlling: device.id, volume: device.state?.vol ?? null, karousel: device.state?.karousel ?? false })
  usePlayer.setState({ unshuffled: null, station: null, transition: null })
  if (first === null) {
    const state = device.state
    shownFrom = state?.i ?? 0
    shownIds = state?.song ? [state.song.id] : []
    usePlayer.setState({ queue: state?.song ? [songOf(state.song)] : [], index: state?.song ? 0 : -1, playback: 'idle', currentTime: 0, duration: 0, source: '' })
  } else {
    shownFrom = first
    shownIds = null
  }
  if (device.state) heardState(device.state)
  window.clearInterval(clockTimer)
  clockTimer = window.setInterval(() => {
    if (clock.runs) usePlayer.setState({ currentTime: clockNow() })
  }, 500)
  watching = true
  say({ k: 'watch', on: true }, device.connection)
  shareSoon()
}

/** Stops being the remote control. That device plays on; this one shows its own music again, paused. */
export function letGo(): void {
  if (!remote.player) return
  const device = controlled()
  if (device) say({ k: 'watch', on: false }, device.connection)
  window.clearInterval(clockTimer)
  window.clearTimeout(graceTimer)
  remote.player = null
  show({ controlling: null, volume: null })
  const mine = aside
  aside = null
  if (!mine) return
  usePlayer.setState({
    queue: mine.queue,
    unshuffled: mine.unshuffled,
    index: mine.index,
    shuffle: mine.shuffle,
    repeat: mine.repeat,
    source: mine.source,
    station: mine.station,
    playback: mine.queue.length ? 'paused' : 'idle',
    currentTime: mine.position,
    duration: mine.queue[mine.index]?.duration ?? 0,
  })
}

/**
 * Picking a device. What plays here moves there, song, place and queue. If
 * nothing plays here but music is on there already, this just becomes its
 * remote control.
 */
export async function playOn(id: string): Promise<void> {
  const device = now().devices.find((entry) => entry.id === id)
  if (!device || now().busy || now().controlling === id) return
  const player = usePlayer.getState()
  const playing = player.playback === 'playing' || player.playback === 'loading'
  const busyThere = device.state?.p === 'playing' || device.state?.p === 'loading'
  if (!player.queue.length || (!playing && busyThere)) {
    takeControl(device, null)
    return
  }
  const from = controlled()
  const { from: first, to } = windowOf(player.queue.length, player.index)
  show({ busy: id })
  const done = await order(device, {
    do: 'load',
    songs: player.queue.slice(first, to).map(refOf),
    i: player.index - first,
    pos: toMs(playbackTime()),
    play: playing,
    src: player.source,
    repeat: player.repeat,
  })
  show({ busy: null })
  if (!report(device, done)) return
  const there = now().devices.find((entry) => entry.id === id)
  if (!there) return
  if (from) void order(from, { do: 'pause' })
  takeControl(there, -first)
}

/** Brings the music back to this device, and pauses the other one. */
export async function playHere(): Promise<void> {
  const device = controlled()
  if (!remote.player) return
  const player = usePlayer.getState()
  const songs = player.queue.filter((song) => !unplayable.has(song))
  const current = player.queue[player.index]
  const wanted = player.queue.slice(0, Math.max(0, player.index)).filter((song) => !unplayable.has(song)).length
  const here = current && !unplayable.has(current)
  const queue = {
    songs,
    index: Math.min(wanted, songs.length - 1),
    position: here ? clockNow() : 0,
    play: player.playback === 'playing' || player.playback === 'loading',
    source: player.source,
    repeat: player.repeat,
  }
  if (player.queue.length && !songs.length) {
    toast(t('This music isn’t on this device, so it plays on over there.'), 'warning')
    letGo()
    return
  }
  if (device) void order(device, { do: 'pause' })
  letGo()
  if (songs.length) await usePlayer.getState().takeOver(queue)
}

// -------------------------------------------------------------------- start --

let started = false

/** Called once, when Kultr opens. */
export function startDevices(): void {
  if (started) return
  started = true
  useAuth.subscribe(refreshConnection)
  refreshConnection()

  usePlayer.subscribe((state, previous) => {
    if (!me || remote.player) return
    if (state.queue !== previous.queue) shareQueueSoon()
    // A long queue travels in part, and the part moves along with the track.
    else if (state.index !== previous.index && state.queue.length > 500) shareQueueSoon()
    shareSoon()
  })
  useSettings.subscribe((state, previous) => {
    if (state.volume !== previous.volume || state.muted !== previous.muted || state.injektAutoQueue !== previous.injektAutoQueue) shareSoon()
  })
  // Clocks drift apart over a long track.
  window.setInterval(() => {
    if (watchers.size && !remote.player && usePlayer.getState().playback === 'playing') shareState(true)
  }, 20_000)
  // Say goodbye rather than leave the others waiting.
  window.addEventListener('pagehide', () => line?.close())
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      stop()
      profile = null
      refreshConnection()
    }
  })
}
