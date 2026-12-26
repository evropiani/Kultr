import type { Song } from '@/api/types'
import { t } from '@/i18n'
import { isAwake, joinVisit, leaveVisit, lookAround, saved, save, say, setEnabled, thisOs, toast, useDevices, type Known, type Me } from './center'
import { doorOfCode, Lock, newCode, newKeyPair, randomBytes, roomOf, toBase64url, visitSecret, type Bytes } from './crypto'
import { dropCovers } from './covers'
import { tidyLinks, VisitMusic } from './music'
import { readMessage, type Hello, type Knock, type LinkMessage, type Welcome } from './protocol'
import { Line } from './socket'

/**
 * Visits: a device that isn't the person's own, connected with a code for a
 * while. It may be in another network and signed in to nothing; either of the
 * two can play its music on the other.
 *
 * A visit ends when one of them says so, or when they have lost each other for
 * a minute. Then nothing is left of it, and the next one takes a new code.
 */

export interface SavedVisit {
  id: string
  /** What the two rooms and keys are made from, as with a group. */
  secret: string
  peer: Known
  /** When the two last had each other, in milliseconds. */
  at: number
  asleep?: boolean
  /** Share links made on the server for it, by profile. */
  links?: Record<string, string[]>
}

export interface Visit extends SavedVisit {
  asleep: boolean
  links: Record<string, string[]>
  me: Me | null
  line: Line | null
  /** The other device's connection, or null while it is away. */
  connection: string | null
  /** This device's songs the other one knows of, and so may ask for. */
  offered: Map<string, Song>
  music: VisitMusic
  timer: number
}

/** As the list shows it. */
export interface VisitShown {
  id: string
  peer: Known
  here: boolean
  asleep: boolean
}

export const visits = new Map<string, Visit>()

const MOST = 5
/** How long the two may lose each other: a lift, or a change of networks. */
const AWAY_MS = 60_000
/** A phone that said it goes to sleep may stay away for a night. */
const ASLEEP_MS = 12 * 60 * 60_000
const CODE_MS = 10 * 60_000
const KNOCK_MS = 3_000
const NOBODY_MS = 20_000

// Asked for when needed: center.ts and this one need each other.
const show = (patch: Partial<ReturnType<typeof useDevices.getState>>) => useDevices.setState(patch)
const now = () => useDevices.getState()

function changed(): void {
  saved.visits = [...visits.values()].map(({ id, secret, peer, at, asleep, links }) => ({ id, secret, peer, at, asleep, links }))
  save()
  show({ visits: [...visits.values()].map(({ id, peer, connection, asleep }) => ({ id, peer, here: connection !== null, asleep })) })
}

function open(from: SavedVisit): Visit {
  const visit: Visit = { ...from, asleep: Boolean(from.asleep), links: from.links ?? {}, me: null, line: null, connection: null, offered: new Map(), music: undefined!, timer: 0 }
  visit.music = new VisitMusic(visit)
  visits.set(visit.id, visit)
  void joinVisit(visit)
  return visit
}

let beat = 0

/** After Kultr was opened again: back to the visits that can't have ended meanwhile. */
export function resumeVisits(): void {
  for (const visit of visits.values()) forget(visit)
  visits.clear()
  for (const entry of saved.visits) {
    // The other end has given up on this one by now.
    if (Date.now() - entry.at > (entry.asleep ? ASLEEP_MS : AWAY_MS * 1.5)) leaveLinks(entry)
    else open(entry)
  }
  changed()
  window.clearInterval(beat)
  beat = window.setInterval(() => {
    for (const visit of visits.values()) if (visit.connection) visit.at = Date.now()
    if (visits.size) changed()
  }, 30_000)
}

/** The page is closing: a reload gets back in time, a closed tab doesn't. */
export function leaveVisits(): void {
  for (const visit of visits.values()) {
    if (visit.connection) visit.at = Date.now()
    visit.line?.close()
  }
  if (visits.size) changed()
}

/** The other device is there. */
export function visitHere(visit: Visit, connection: string, hello: Hello): void {
  window.clearTimeout(visit.timer)
  visit.timer = 0
  visit.connection = connection
  visit.asleep = false
  visit.at = Date.now()
  visit.peer = { ...visit.peer, name: hello.name.slice(0, 60), os: hello.os }
  changed()
}

/** The two have lost each other: a dropout for now, and the end of the visit if it lasts. */
export function visitLost(visit: Visit | undefined): void {
  if (!visit || visits.get(visit.id) !== visit) return
  visit.connection = null
  changed()
  if (visit.timer) return
  visit.timer = window.setTimeout(() => endVisit(visit, 'lost'), visit.asleep ? ASLEEP_MS : AWAY_MS)
}

function forget(visit: Visit): void {
  window.clearTimeout(visit.timer)
  visit.music.close()
  const { me, line } = visit
  // What was said last may still be on its way.
  window.setTimeout(() => {
    if (me) me.over = true
    line?.close()
  }, 500)
}

/** Ends a visit: `here` the person did it, `there` the other device, `lost` neither. */
export function endVisit(visit: Visit, how: 'here' | 'there' | 'lost' | 'replaced'): void {
  if (visits.get(visit.id) !== visit) return
  if (how === 'here') void say({ k: 'bye' }, undefined, visit.me)
  leaveVisit(visit)
  visits.delete(visit.id)
  forget(visit)
  dropCovers(visit.id)
  leaveLinks(visit)
  changed()
  if (how === 'there') toast(t('%@ disconnected.', visit.peer.name))
  else if (how === 'lost') toast(t('The connection to %@ was lost. Connect again with a new code.', visit.peer.name), 'warning')
}

/** The ✕ beside its name. */
export function disconnect(id: string): void {
  const visit = visits.get(id)
  if (visit) endVisit(visit, 'here')
}

/** Its share links on the server have no use any more. */
function leaveLinks(entry: SavedVisit): void {
  for (const [profile, links] of Object.entries(entry.links ?? {})) saved.oldLinks[profile] = [...(saved.oldLinks[profile] ?? []), ...links]
  save()
  void tidyLinks()
}

export function rememberLinks(visit: Visit, profile: string, links: string[]): void {
  visit.links[profile] = [...(visit.links[profile] ?? []), ...links]
  changed()
}

async function begin(secret: Bytes, peer: Known): Promise<void> {
  // The same device with a new code: the old visit is this one now.
  for (const visit of [...visits.values()]) if (visit.peer.id === peer.id) endVisit(visit, 'replaced')
  const id = (await roomOf(secret)).slice(0, 10)
  open({ id, secret: toBase64url(secret), peer: { ...peer, name: peer.name.slice(0, 60) }, at: Date.now() })
  changed()
  toast(t('Connected with %@.', peer.name.slice(0, 60)), 'success')
}

// --------------------------------------------------------------- the code --

let codeLine: Line | null = null
let codeTimer = 0
let work: Promise<unknown> = Promise.resolve()

/** Shows a code that connects one other device, whoever's it is. */
export async function showVisitCode(): Promise<void> {
  hideVisitCode()
  if (visits.size >= MOST) {
    toast(t('Up to five shared devices can be connected. Disconnect one first.'), 'warning')
    return
  }
  const code = newCode('visit')
  show({ visitCode: code })
  const [{ room, linkKey }, keys] = await Promise.all([doorOfCode(code, 'visit'), newKeyPair()])
  const lock = await Lock.link(room, linkKey)
  if (now().visitCode !== code) return
  let let_in: { pub: string; welcome: string } | null = null
  const through: Line = new Line(room, {
    open: () => {},
    message: (from, sealed) => {
      work = work
        .then(async () => {
          const message = readMessage<LinkMessage>(await lock.open(sealed)) as Knock | null
          if (message?.k !== 'knock' || message.id === saved.id) return
          if (let_in) {
            // It didn't hear the answer. Anybody else is too late: a code is for one device.
            if (let_in.pub === message.pub) through.send(let_in.welcome, from)
            return
          }
          const secret = await visitSecret(keys, message.pub, message.pub, keys.pub, linkKey)
          const welcome: Welcome = { k: 'welcome', s: toBase64url(randomBytes(9)), n: 1, to: message.pub, id: saved.id, name: now().name, os: thisOs(), pub: keys.pub }
          let_in = { pub: message.pub, welcome: await lock.seal(welcome) }
          through.send(let_in.welcome, from)
          if (codeLine === through) hideVisitCode()
          await begin(secret, { id: message.id, name: message.name, os: message.os })
        })
        .catch((err) => console.warn('[kultr] could not answer to the code', err))
    },
  })
  codeLine = through
  codeTimer = window.setTimeout(hideVisitCode, CODE_MS)
}

export function hideVisitCode(): void {
  window.clearTimeout(codeTimer)
  const old = codeLine
  codeLine = null
  // The answer may have to be said again.
  if (old) window.setTimeout(() => old.close(), 15_000)
  if (now().visitCode) show({ visitCode: null })
}

let knocks = 0

/** Connects with the device that shows `code`. */
export async function enterVisitCode(code: string): Promise<boolean> {
  if (visits.size >= MOST) {
    toast(t('Up to five shared devices can be connected. Disconnect one first.'), 'warning')
    return false
  }
  const mine = ++knocks
  // Typing in a code says it all: the switch goes on with it.
  if (!saved.enabled) setEnabled(true)
  show({ knocking: true })
  for (let i = 0; i < 20 && !isAwake(); i++) await new Promise((resolve) => window.setTimeout(resolve, 100))
  if (!isAwake()) {
    // Another tab is the device, or this page can't encrypt: the list says which.
    show({ knocking: false, sheetOpen: true })
    return false
  }
  const [{ room, linkKey }, keys] = await Promise.all([doorOfCode(code, 'visit'), newKeyPair()])
  const lock = await Lock.link(room, linkKey)
  const session = toBase64url(randomBytes(9))
  const got = await new Promise<{ secret: Bytes; peer: Known } | null>((resolve) => {
    let count = 0
    const knock = async () => {
      const message: Knock = { k: 'knock', s: session, n: ++count, id: saved.id, name: now().name, os: thisOs(), pub: keys.pub }
      through.send(await lock.seal(message))
    }
    const finish = (found: { secret: Bytes; peer: Known } | null) => {
      window.clearInterval(again)
      window.clearTimeout(giveUp)
      through.close()
      resolve(found)
    }
    const again = window.setInterval(() => (mine === knocks ? void knock() : finish(null)), KNOCK_MS)
    const giveUp = window.setTimeout(() => finish(null), NOBODY_MS)
    const through: Line = new Line(room, {
      open: () => void knock(),
      joined: () => void knock(),
      message: (_from, sealed) => {
        void (async () => {
          const message = readMessage<LinkMessage>(await lock.open(sealed))
          if (message?.k !== 'welcome' || message.to !== keys.pub) return
          finish({ secret: await visitSecret(keys, message.pub, keys.pub, message.pub, linkKey), peer: { id: message.id, name: message.name, os: message.os } })
        })().catch((err) => console.warn('[kultr] could not connect with the code', err))
      },
    })
  })
  if (mine !== knocks) return false
  show({ knocking: false })
  if (!got) {
    toast(t('No device answered to this code. Check it, and that the other device still shows it.'), 'warning')
    return false
  }
  await begin(got.secret, got.peer)
  window.setTimeout(lookAround, 1_000)
  return true
}
