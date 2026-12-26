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
  doorOfCode,
  fromBase64url,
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
import { heardCover, sendCover } from './covers'
import {
  findSongs,
  isVisiting,
  placeOf,
  PROTOCOL,
  readMessage,
  refOf,
  songOf,
  visitingSong,
  windowOf,
  wireId,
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
import { offerSongs, reach, refFor, tidyLinks } from './music'
import { remote, type RemotePlayer } from './remote'
import { findLinks, writeLink, type ServerLink } from './serverLink'
import { Line } from './socket'
import { endVisit, hideVisitCode, leaveVisits, resumeVisits, visitHere, visitLost, visits, type SavedVisit, type Visit, type VisitShown } from './visits'
import { onSystemVolume, setSystemVolume, systemVolume, watchSystemVolume } from './volume'

/**
 * Konnekt: this Kultr, the others linked with it, and what they do
 * for each other. Every Kultr is both ends at once: it plays what another
 * one asks for, and can be the remote control for another.
 *
 * The person's own devices are a group and share one room. A device of
 * somebody else is a visit (visits.ts) and has a room for the two of them.
 * What is said in either is the same; only the music travels differently
 * (music.ts), because a visitor can't sign in to this library.
 *
 * How it works is in docs/KONNEKT.md.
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
  /** The device's own, or the visit's for one that isn't the person's. */
  id: string
  /** The visit it is here on, or null for one of the person's own. */
  visit: string | null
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
  q: string
  id: string
  name: string
  os: DeviceOs
  number: string
}

export interface Known {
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
  visits: SavedVisit[]
  /** Share links on a server that couldn't be deleted yet, by profile. */
  oldLinks: Record<string, string[]>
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
  /** Devices that aren't the person's own, connected with a code for a while. */
  visits: VisitShown[]
  /** The code this device shows for one of them. */
  visitCode: string | null
  /** A code was typed in, and the device that shows it hasn't answered yet. */
  knocking: boolean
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

export const thisOs = (): DeviceOs => (desktop() ? 'desktop' : 'web')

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
  const fresh: Saved = { id: toBase64url(randomBytes(12)), name: '', enabled: false, groups: {}, known: {}, visits: [], oldLinks: {} }
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Partial<Saved> | null
    return saved?.id ? { ...fresh, ...saved } : fresh
  } catch {
    return fresh
  }
}

export const saved = readSaved()

export function save(): void {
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
  visits: [],
  visitCode: null,
  knocking: false,
  controlling: null,
  volume: null,
  karousel: false,
  busy: null,
  sheetOpen: false,
}))

const show = useDevices.setState
const now = useDevices.getState
export const toast = (message: string, kind: 'info' | 'success' | 'warning' | 'error' = 'info') => useToast.getState().show(message, kind)

// ------------------------------------------------------------- connection --

/** Goes up with every start and stop, so what was under way for an old one can tell. */
let turn = 0
let profile: ServerProfile | null = null
let line: Line | null = null
let retry = 0
let releaseTab: (() => void) | null = null

/** What this device is in a room: a new one for every connection. */
export interface Me {
  line: Line
  session: string
  count: number
  keys: KeyPair
  lock: Lock
  /** For being asked at the door, which only the group's room has. */
  link: Lock | null
  /** The last number heard from each session, so nothing counts twice. */
  heard: Map<string, number>
  /** Connections that show this device's queue and want to hear of changes. */
  watchers: Set<string>
  visit: Visit | null
  /** A newer one took its place, or it left. */
  over: boolean
}
let me: Me | null = null
let group: Group | null = null

/** This device in every room it is in right now. */
const rooms = (): Me[] => [me, ...[...visits.values()].map((visit) => visit.me)].filter((one): one is Me => one !== null)

/** This device in the room where `device` is. */
const roomWith = (device: Device): Me | null => (device.visit === null ? me : (visits.get(device.visit)?.me ?? null))

/** Sealing and opening take a moment; one after the other keeps the order. */
let outbox: Promise<unknown> = Promise.resolve()
let inbox: Promise<unknown> = Promise.resolve()

/** Without the envelope's own parts, which `say` fills in. */
export type Unsent<T> = T extends unknown ? Omit<T, 's' | 'n'> : never

export function say(message: Unsent<GroupMessage>, to: string | undefined, sender: Me | null): Promise<unknown> {
  if (!sender || sender.over) return outbox
  outbox = outbox
    .then(async () => {
      const sealed = await sender.lock.seal({ ...message, s: sender.session, n: ++sender.count })
      if (!sender.over) sender.line.send(sealed, to)
    })
    .catch((err) => console.warn('[kultr] could not send to the other devices', err))
  return outbox
}

/** To one device, wherever it is. */
export const sayTo = (device: Device, message: Unsent<GroupMessage>): Promise<unknown> => say(message, device.connection, roomWith(device))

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

/** The switch: goes up with every change, so what was under way for the old one can tell. */
let power = 0
let on = false
/** This tab is the device, and may connect. */
let awake = false
export const isAwake = (): boolean => awake

/** Starts, stops or starts over, to match the switch and the library in use. */
export function refreshConnection(): void {
  forgetOldProfiles(useAuth.getState().profiles)
  if (saved.enabled !== on) {
    on = saved.enabled
    power++
    if (on) void wake(power)
    else sleep()
  } else if (awake) refreshGroup()
}

async function wake(mine: number): Promise<void> {
  if (!canEncrypt()) {
    show({ phase: 'insecure' })
    return
  }
  if (!(await takeTab(mine))) return
  awake = true
  show({ phase: 'off' })
  watchSystemVolume(true)
  refreshGroup()
  resumeVisits()
}

function sleep(): void {
  awake = false
  stop()
  hideVisitCode()
  profile = null
  watchSystemVolume(false)
  releaseTab?.()
  releaseTab = null
}

/** The person's own devices, which come with the library in use. */
function refreshGroup(): void {
  const auth = useAuth.getState()
  const wanted = auth.status === 'connected' ? auth.activeProfile() : null
  if (wanted?.id === profile?.id && (wanted !== null) === (now().phase !== 'off')) return
  stop()
  profile = wanted
  if (!wanted) return
  void tidyLinks()
  show({ phase: 'connecting' })
  void find(turn)
}

function leaveGroup(): void {
  if (me) me.over = true
  me = null
  line?.close()
  line = null
  group = null
}

function stop(): void {
  turn++
  window.clearTimeout(retry)
  if (remote.player && !controlledVisit()) letGo()
  hideCode()
  leaveGroup()
  offered = null
  show((state) => ({ phase: 'off', number: null, company: false, unanswered: false, devices: visitorsOnly(state.devices), known: [], requests: [], busy: null }))
}

const visitorsOnly = (devices: Device[]): Device[] => devices.filter((device) => device.visit !== null)

/** Two tabs of one browser would be one device twice: the first one has it, the next takes over when it closes. */
async function takeTab(mine: number): Promise<boolean> {
  if (!navigator.locks) return true
  const got = await new Promise<boolean>((resolve) => {
    void navigator.locks.request('kultr.devices', { ifAvailable: true }, (lock) => {
      if (!lock || mine !== power) {
        resolve(Boolean(lock))
        return
      }
      return new Promise<void>((release) => {
        releaseTab = release
        resolve(true)
      })
    })
  })
  if (got) return mine === power
  if (mine !== power) return false
  show({ phase: 'elsewhere' })
  await new Promise<void>((resolve) => {
    void navigator.locks.request('kultr.devices', () => {
      if (mine !== power) {
        resolve()
        return
      }
      return new Promise<void>((release) => {
        releaseTab = release
        resolve()
      })
    })
  })
  return mine === power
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
  if (me) me.over = true
  me = null
  closeRequests([...doors.keys()])
  show((state) => ({ phase: 'connecting', number: null, unanswered: false, devices: visitorsOnly(state.devices), requests: [] }))
  const through: Line = new Line(room, {
    open: () => {
      if (me) me.over = true
      me = newMe(through, keys, lock, link, null)
      if (!controlledVisit()) watching = false
      show({ phase: 'ready' })
      lookAround()
      shareState(true, undefined, me)
    },
    message: hear(() => me),
    left: (connection) => {
      me?.watchers.delete(connection)
      forgetRequests(connection)
      gone(connection)
    },
    down: () => {
      if (now().phase === 'ready') show({ phase: 'offline' })
    },
  })
  line = through
}

/** A new session each time: what was said to the last one is void. */
const newMe = (through: Line, keys: KeyPair, lock: Lock, link: Lock | null, visit: Visit | null): Me => ({
  line: through,
  session: toBase64url(randomBytes(9)),
  count: 0,
  keys,
  lock,
  link,
  heard: new Map(),
  watchers: new Set(),
  visit,
  over: false,
})

const hear = (reader: () => Me | null) => (from: string, sealed: string) => {
  inbox = inbox.then(() => receive(from, sealed, reader())).catch((err) => console.warn('[kultr] a message from another device failed', err))
}

/** Joins the room of a visit; the visit keeps itself up from here. */
export async function joinVisit(visit: Visit): Promise<void> {
  const secret = fromBase64url(visit.secret)
  const [lock, room, keys] = await Promise.all([Lock.group(secret), roomOf(secret), newKeyPair()])
  if (visits.get(visit.id) !== visit) return
  const through: Line = new Line(room, {
    open: () => {
      if (visit.me) visit.me.over = true
      visit.me = newMe(through, keys, lock, null, visit)
      if (now().controlling === visit.id) watching = false
      greet(true, undefined, visit.me)
      shareState(true, undefined, visit.me)
      // Nobody there, or somebody whose phone froze and who won't answer.
      visitLost(visit)
    },
    message: hear(() => visit.me),
    left: (connection) => {
      visit.me?.watchers.delete(connection)
      gone(connection)
      if (visit.connection === connection) visitLost(visit)
    },
    down: () => {
      const device = now().devices.find((entry) => entry.visit === visit.id)
      if (device) gone(device.connection)
      visitLost(visit)
    },
  })
  visit.line = through
}

/** Leaves it for good: the visit is over. */
export function leaveVisit(visit: Visit): void {
  if (now().controlling === visit.id) letGo()
  show((state) => ({ devices: state.devices.filter((device) => device.visit !== visit.id), busy: state.busy === visit.id ? null : state.busy }))
  usePlayer.getState().dropVisit(visit.id)
  if (!aside) return
  // This device's own queue, which is out of sight right now.
  const stays = (song: Song) => song.kultrVisit?.visit !== visit.id
  const index = Math.max(0, aside.queue.slice(0, aside.index).filter(stays).length)
  const queue = aside.queue.filter(stays)
  aside = { ...aside, queue, unshuffled: aside.unshuffled?.filter(stays) ?? null, index: queue.length ? Math.min(index, queue.length - 1) : -1 }
}

function greet(askBack: boolean, to: string | undefined, who: Me | null): void {
  if (!who) return
  const lib = !who.visit && group?.account ? 'n' : ''
  void say({ k: 'hello', v: PROTOCOL, id: saved.id, name: now().name, os: thisOs(), pub: who.keys.pub, lib, ...(askBack ? { ask: true } : {}) }, to, who)
}

/** Asks who is there, and lets go of those who don't answer: a phone iOS froze still looks connected. */
export function lookAround(): void {
  const open = rooms()
  if (!open.length) return
  const before = new Map(now().devices.map((device) => [device.id, device.session]))
  const look = ++looks
  for (const one of open) greet(true, undefined, one)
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

async function receive(from: string, sealed: string, reader: Me | null): Promise<void> {
  if (!reader || reader.over) return
  const { visit } = reader
  if (reader.link?.fits(sealed)) {
    const message = readMessage<LinkMessage>(await reader.link.open(sealed))
    if (message && reader === me) await heardAtTheDoor(from, message, { line: reader.line, lock: reader.link, keeper })
    return
  }
  const message = readMessage<GroupMessage>(await reader.lock.open(sealed))
  if (!message || reader.over) return
  if (message.n <= (reader.heard.get(message.s) ?? 0)) return
  reader.heard.set(message.s, message.n)

  if (message.k === 'hello') {
    if (message.id === saved.id) return
    heardHello(from, message, reader)
    if (message.ask) {
      greet(false, from, reader)
      shareState(true, from, reader)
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
        reader.watchers.add(from)
        shareQueue(from, reader)
        shareState(true, from, reader)
      } else reader.watchers.delete(from)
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
      if (!visit && message.to === saved.id) await moveOn(message.pub, message.box, reader)
      break
    case 'removed':
      if (!visit && message.to === saved.id) wasRemoved()
      break
    case 'bye':
      if (visit) endVisit(visit, 'there')
      break
    case 'nap':
      if (visit) visit.asleep = true
      break
    case 'art':
      if (visit) void sendCover(visit, device, message.id)
      break
    case 'pic':
      if (visit) heardCover(visit, message)
      break
    case 'rtc':
      if (visit && message.to === reader.session) visit.music.heard(message)
      break
  }
}

function patchDevice(id: string, patch: Partial<Device>): void {
  show((state) => ({ devices: state.devices.map((device) => (device.id === id ? { ...device, ...patch } : device)) }))
}

function heardHello(connection: string, hello: Hello, reader: Me): void {
  const { visit } = reader
  if (visit) {
    // The code let in one device, and only that one.
    if (hello.id !== visit.peer.id) return
    visitHere(visit, connection, hello)
  }
  const id = visit?.id ?? hello.id
  answered.set(id, looks)
  const old = now().devices.find((device) => device.id === id)
  const device: Device = {
    id,
    visit: visit?.id ?? null,
    name: hello.name.slice(0, 60),
    os: hello.os,
    connection,
    session: hello.s,
    pub: hello.pub,
    sameLibrary: !visit && hello.lib === 'n' && Boolean(group?.account),
    state: old?.session === hello.s ? old.state : null,
  }
  show((state) => ({
    devices: [...state.devices.filter((entry) => entry.id !== device.id), device].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  }))
  if (!visit) remember({ id: device.id, name: device.name, os: device.os })
  // Back after a dropout, while this Kultr is its remote control.
  if (now().controlling === device.id && (!watching || old?.session !== hello.s)) {
    window.clearTimeout(graceTimer)
    watching = true
    void say({ k: 'watch', on: true }, connection, reader)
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
  // A visit lasts a while longer than this, and ends for both at once.
  if (device.visit) visitLost(visits.get(device.visit))
  if (now().controlling !== device.id || device.visit) return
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
  const q = await commitment(keys.pub, r)
  if (mine !== turn) return
  leaveGroup()
  show((state) => ({ phase: 'asking', number: null, company: false, unanswered: false, devices: visitorsOnly(state.devices), requests: [] }))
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
    const base = { k: 'ask' as const, s: session, n: ++count, id: saved.id, name: now().name, os: thisOs(), q }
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
          if (message.k !== 'check' && message.k !== 'allow' && message.k !== 'deny') return
          if (message.to !== saved.id || message.q !== q) return
          if (message.k === 'check') {
            // The first answer counts: another one can't change the number.
            if (checked) return
            checked = { t: message.t, a: fromBase64url(message.a), at: Date.now() }
            show({ number: await checkNumber(q, r, checked.a), unanswered: false })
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
          if (toBase64url(await checkAnswer(secret, q, checked.t)) !== toBase64url(checked.a)) return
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

const linked = () => toast(t('This device is linked. Your devices are under Konnekt.'), 'success')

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
  const left = [...doors].filter(([, waiting]) => waiting.from === connection).map(([q]) => q)
  if (left.length) closeRequests(left)
}

function closeRequests(questions: string[]): void {
  for (const q of questions) doors.delete(q)
  show((state) => ({ requests: state.requests.filter((request) => !questions.includes(request.q)) }))
}

async function heardAtTheDoor(from: string, message: LinkMessage, door: Door): Promise<void> {
  if (message.k !== 'ask' && message.k !== 'allow' && message.k !== 'deny') return
  if (message.k !== 'ask') {
    // Answered on another device.
    if (doors.get(message.q)?.id === message.to) closeRequests([message.q])
    return
  }
  if (message.id === saved.id || !group) return
  const { q } = message
  if (!q) {
    // Up to 1.18, a device in between could have made the numbers match.
    if (performance.now() - oldKultrAt > 10 * 60_000) toast(t('“%@” wants to be linked for Konnekt, but its Kultr is too old. Update it first.', message.name.slice(0, 60)), 'warning')
    oldKultrAt = performance.now()
    return
  }
  if (refused.has(q) || !door.keeper.hears(q, Date.now())) return
  const secret = fromBase64url(group.secret)
  if (!message.pub) {
    const step = stepAt(Date.now())
    const check: Check = { k: 'check', s: toBase64url(randomBytes(9)), n: 1, to: message.id, q, t: step, a: toBase64url(await checkAnswer(secret, q, step)) }
    door.line.send(await door.lock.seal(check), from)
    return
  }
  const r = fromBase64url(message.r!)
  if (!timely(message.t!, Date.now()) || (await commitment(message.pub, r)) !== q) return
  const number = await checkNumber(q, r, await checkAnswer(secret, q, message.t!))
  // One for each connection, and none that pushes another off the screen.
  const before = [...doors].filter(([other, waiting]) => other !== q && waiting.from === from).map(([other]) => other)
  if (before.length) closeRequests(before)
  if (!doors.has(q) && doors.size >= WAITING) return
  doors.set(q, { door, id: message.id, pub: message.pub, from })
  show((state) => {
    const request: JoinRequest = { q, id: message.id, name: message.name.slice(0, 60), os: message.os, number }
    const known = state.requests.some((entry) => entry.q === q)
    return { requests: known ? state.requests.map((entry) => (entry.q === q ? request : entry)) : [...state.requests, request] }
  })
}

/** The answer to "Allow this device?" */
export async function answer(q: string, allow: boolean): Promise<void> {
  const waiting = doors.get(q)
  closeRequests([q])
  if (!waiting || !group) return
  const base = { s: toBase64url(randomBytes(9)), n: 1, to: waiting.id, q }
  if (!allow) {
    refused.add(q)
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
  const { room, linkKey } = await doorOfCode(code)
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
  // Typing in a code says it all: the switch goes on with it.
  if (!saved.enabled) setEnabled(true)
  for (let i = 0; i < 20 && !profile; i++) await new Promise((resolve) => window.setTimeout(resolve, 100))
  if (!profile) return
  const mine = ++turn
  window.clearTimeout(retry)
  if (remote.player && !controlledVisit()) letGo()
  hideCode()
  show({ phase: 'connecting' })
  const { room, linkKey } = await doorOfCode(code)
  if (mine === turn) await ask(room, linkKey, false, mine)
}

// ------------------------------------------------------------- the switch --

export function setEnabled(enabled: boolean): void {
  // Switched off, this device is nobody's: the visits end too.
  if (!enabled) for (const visit of [...visits.values()]) endVisit(visit, 'here')
  saved.enabled = enabled
  save()
  show({ enabled })
  refreshConnection()
}

export function rename(name: string): void {
  saved.name = name.trim().slice(0, 60)
  save()
  show({ name: saved.name || defaultName() })
  for (const one of rooms()) greet(false, undefined, one)
}

/** From "waiting to be let in" or "not allowed": asks again, or goes back to the group it had. */
export function askAgain(): void {
  const mine = ++turn
  window.clearTimeout(retry)
  leaveGroup()
  show({ phase: 'connecting' })
  void find(mine)
}

/** Nobody left to let this device in: a new group that begins with it. The others have to ask from now on. */
export async function startOver(): Promise<void> {
  const client = maybeClient()
  if (!client || !profile || isLocalProfile(profile)) return
  const mine = ++turn
  leaveGroup()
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
  const others = now().devices.filter((device) => device.visit === null)
  for (const device of others) {
    if (device.id === id) void sayTo(device, { k: 'removed', to: id })
    else void sayTo(device, { k: 'moved', to: device.id, ...(await boxFor(device.id, device.pub, { s: next.secret, p: next.link })) })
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
  toast(t('This device was removed from Konnekt.'), 'warning')
}

// ----------------------------------------------- playing for other devices --

const toMs = (seconds: number): number => Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000))

/** What this device itself is doing. As a remote control, its own music is paused and out of sight. */
function ownState(visit: Visit | null = null): Unsent<DeviceState> {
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
    // The computer's own volume where Kultr can get at it, else Kultr's.
    vol: systemVolume() ?? Math.round((settings.muted ? 0 : settings.volume) * 100),
    shuffle: player.shuffle,
    karousel: settings.injektAutoQueue,
    repeat: player.repeat,
    src: player.source,
    song: song ? refFor(song, visit) : null,
  }
}

let shared: { signature: string; pos: number; at: number } | null = null
let shareTimer = 0

const signatureOf = (state: Unsent<DeviceState>): string =>
  JSON.stringify([state.p, state.i, state.total, state.vol, state.shuffle, state.karousel, state.repeat, state.src, state.song?.id, Math.round(state.dur / 1000)])

/** Tells the others what is playing here, when that changed or `always`: everyone, one room, or one device in it. */
function shareState(always: boolean, to?: string, who?: Me | null): void {
  const audience = who ? [who] : rooms()
  if (!audience.length) return
  const state = ownState()
  if (!always && shared) {
    // The others run the clock themselves; only a jump is news.
    const expected = shared.pos + (state.p === 'playing' ? performance.now() - shared.at : 0)
    if (signatureOf(state) === shared.signature && Math.abs(expected - state.pos) < 1_500) return
  }
  if (!to && !who) shared = { signature: signatureOf(state), pos: state.pos, at: performance.now() }
  for (const one of audience) void say(one.visit ? ownState(one.visit) : state, to, one)
}

export function shareSoon(): void {
  if (shareTimer || !rooms().length) return
  shareTimer = window.setTimeout(() => {
    shareTimer = 0
    shareState(false)
  }, 150)
}

let queueTimer = 0

/** The queue, for one device that asked or for everyone who shows it. */
function shareQueue(to?: string, who?: Me): void {
  const player = aside ?? usePlayer.getState()
  const { from, to: end } = windowOf(player.queue.length, player.index)
  for (const one of who ? [who] : rooms()) {
    const listeners = to ? [to] : [...one.watchers]
    if (!listeners.length) continue
    const songs = player.queue.slice(from, end).map((song) => refFor(song, one.visit))
    const message: Unsent<QueueMessage> = { k: 'queue', from, total: player.queue.length, i: player.index, songs }
    for (const listener of listeners) void say(message, listener, one)
  }
}

const watched = (): boolean => rooms().some((one) => one.watchers.size > 0)

function shareQueueSoon(): void {
  if (queueTimer || !watched()) return
  queueTimer = window.setTimeout(() => {
    queueTimer = 0
    shareQueue()
  }, 200)
}

/** Whether the browser would refuse to make a sound: nobody has touched this page yet. */
const silenced = (): boolean => thisOs() === 'web' && navigator.userActivation?.hasBeenActive === false

async function obey(command: Command, from: Device): Promise<void> {
  const finish = (result: Pick<Done, 'ok' | 'missing' | 'why'>) => void sayTo(from, { k: 'done', to: command.s, c: command.c, ...result })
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
      case 'volume': {
        const vol = Math.min(100, Math.max(0, command.vol))
        if (!(await setSystemVolume(vol))) player.setVolume(vol / 100)
        break
      }
      case 'give':
        // It wants to hear here what plays there: the same as picking it from here.
        finish({ ok: true })
        await playOn(from.id)
        return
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
        const place = placeOf(player.queue.map((song) => ({ id: wireId(song, from.visit) })), command.i, command.id)
        if (place < 0) break
        if (command.do === 'jump') await player.jumpTo(place)
        else if (command.do === 'remove') player.removeAt(place)
        else player.move(place, Math.min(player.queue.length - 1, Math.max(0, command.dest)))
        break
      }
      case 'add':
      case 'start':
      case 'load': {
        const all = await toSongs(command.songs, from, command.b)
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
        // Somebody else's music: make sure it gets here before anything stops.
        if (songs[index].kultrVisit && !(await reach(songs[index]))) {
          finish({ ok: false, missing, why: 'unreachable' })
          return
        }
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

/**
 * The songs in this library; null for the ones it doesn't have. On a visit
 * the songs are the other device's and play from there, but for those it got
 * from here in the first place.
 */
async function toSongs(refs: SongRef[], from: Device, base?: string): Promise<(Song | null)[]> {
  const { visit } = from
  const wanted = visit === null ? refs : refs.filter((ref) => ref.v)
  const have = await getSongs(wanted.map((ref) => ref.id)).catch(() => [] as Song[])
  const byId = new Map(have.filter(Boolean).map((song) => [song.id, song]))
  if (visit === null) return findSongs(refs, from.sameLibrary, byId, allSongs)
  return refs.map((ref) => (ref.v ? (byId.get(ref.id) ?? visits.get(visit)?.offered.get(ref.id) ?? null) : isVisiting(ref.id) ? null : visitingSong(ref, visit, base)))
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
    void sayTo(device, { k: 'cmd', to: device.session, c, ...what })
  })
}

const controlled = (): Device | undefined => now().devices.find((device) => device.id === now().controlling)

/** The visit whose device is being controlled, also while it can't be reached. */
const controlledVisit = (): Visit | undefined => visits.get(now().controlling ?? '')

/** Tells the controlled device to do something, and the person when it couldn't. */
function tell(what: Order): void {
  const device = controlled()
  if (!device || !roomWith(device)?.line.isOpen) {
    const name = controlledVisit()?.peer.name ?? now().known.find((entry) => entry.id === now().controlling)?.name
    toast(t('%@ can’t be reached right now.', name ?? t('That device')), 'warning')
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
  else if (done.why === 'unreachable') {
    toast(t('The music can’t get to %@: your server can’t be reached from there, and the two devices found no direct way to each other. It may work when one of them is on another network.', device.name), 'warning')
  }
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

/** What the controlled device calls the song shown at `index`. */
function idAt(index: number): string {
  if (shownIds) return shownIds[index] ?? ''
  const song = usePlayer.getState().queue[index]
  return song ? wireId(song, controlledVisit()?.id ?? null) : ''
}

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
    void packed(songs.slice(from, to)).then((load) => tell({ do: 'start', ...load, i: index - from, src: source }))
  },
  add: (songs, position) => void packed(songs.slice(0, 500)).then((load) => tell({ do: 'add', ...load, at: position })),
}

/** Songs as they travel to `device` (the controlled one), on a visit with addresses it can play them from. */
async function packed(songs: Song[], device = controlled()): Promise<{ songs: SongRef[]; b?: string }> {
  const visit = visits.get(device?.visit ?? '')
  return visit ? offerSongs(visit, songs) : { songs: songs.map(refOf) }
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
  const songs = await toSongs(message.songs, device)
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
    if (before) void sayTo(before, { k: 'watch', on: false })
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
    const song = state?.song ? (device.visit && !state.song.v ? visitingSong(state.song, device.visit) : songOf(state.song)) : null
    usePlayer.setState({ queue: song ? [song] : [], index: state?.song ? 0 : -1, playback: 'idle', currentTime: 0, duration: 0, source: '' })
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
  void sayTo(device, { k: 'watch', on: true })
  shareSoon()
}

/** Stops being the remote control. That device plays on; this one shows its own music again, paused. */
export function letGo(): void {
  if (!remote.player) return
  const device = controlled()
  if (device) void sayTo(device, { k: 'watch', on: false })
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
  const load = await packed(player.queue.slice(first, to), device)
  const done = await order(device, {
    do: 'load',
    ...load,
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
  if (device?.visit && player.current()?.kultrVisit?.visit === device.visit) {
    // Its music, not ours: it has to send it over, as if it had picked this device.
    show({ busy: saved.id })
    const done = await order(device, { do: 'give' })
    show({ busy: null })
    if (!done.ok) report(device, done)
    return
  }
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
    if (remote.player || !rooms().length) return
    if (state.queue !== previous.queue && !sameSongs(state.queue, previous.queue)) shareQueueSoon()
    // A long queue travels in part, and the part moves along with the track.
    else if (state.index !== previous.index && state.queue.length > 500) shareQueueSoon()
    shareSoon()
  })
  useSettings.subscribe((state, previous) => {
    if (state.volume !== previous.volume || state.muted !== previous.muted || state.injektAutoQueue !== previous.injektAutoQueue) shareSoon()
  })
  onSystemVolume(shareSoon)
  // Clocks drift apart over a long track.
  window.setInterval(() => {
    if (watched() && !remote.player && usePlayer.getState().playback === 'playing') shareState(true)
  }, 20_000)
  // Say goodbye rather than leave the others waiting.
  window.addEventListener('pagehide', () => {
    line?.close()
    leaveVisits()
  })
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    stop()
    profile = null
    if (!awake) return
    refreshGroup()
    resumeVisits()
  })
}

/** A heart or a cover makes new copies of the songs, which is no news to the others. */
const sameSongs = (a: Song[], b: Song[]): boolean => a.length === b.length && a.every((song, i) => song.id === b[i].id && song.kultrKarousel === b[i].kultrKarousel)
