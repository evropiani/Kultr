import { create } from 'zustand'
import { useAuth, isLocalProfile } from '@/store/auth'
import { saved, thisOs, useDevices } from './center'
import { doorOfCode, Lock, loginSecret, newCode, newKeyPair, openLogin, randomBytes, sealLogin, toBase64url } from './crypto'
import { readLogin, readMessage, type DeviceOs, type Knock, type LinkMessage, type LoginGiven, type LoginUsed, type PassedLogin, type Welcome } from './protocol'
import { Line } from './socket'

/**
 * Signing a new device in with a code. The new one shows it, a Kultr that is
 * signed in types it in, and after its person has said yes the login goes
 * over, locked with a key only the two of them have. Konnekt doesn't have to
 * be on for it; only its messenger is used. docs/KONNEKT.md has the details.
 */

/** A code works once, for this long, while it is on the screen. */
const CODE_MS = 10 * 60_000
const REPEAT_MS = 3_000
const NOBODY_MS = 20_000
/** Reaching the server from the new device may take a while. */
const USED_MS = 45_000

/** Without the envelope's own parts. */
type Unsent<T> = T extends unknown ? Omit<T, 's' | 'n'> : never

const sealer = (lock: Lock) => {
  const s = toBase64url(randomBytes(9))
  let n = 0
  return (message: Unsent<LinkMessage>): Promise<string> => lock.seal({ ...message, s, n: ++n })
}

// ---------------------------------------------------------- the new device --

export interface WaitingForLogin {
  /** The code on the screen, or null while there is none. */
  code: string | null
  /** The device that typed it in, once there is one. */
  from: string | null
  /** What became of it: the person there said no, or the code is too old. */
  over: 'refused' | 'old' | null
}

export const useLoginCode = create<WaitingForLogin>(() => ({ code: null, from: null, over: null }))

let codeLine: Line | null = null
let codeTimer = 0

/** Shows a code. `use` tries the login that comes for it and says whether it worked. */
export async function showLoginCode(use: (login: PassedLogin) => Promise<boolean>): Promise<void> {
  hideLoginCode()
  const code = newCode('login')
  useLoginCode.setState({ code, from: null, over: null })
  const [{ room, linkKey }, keys] = await Promise.all([doorOfCode(code, 'login'), newKeyPair()])
  const lock = await Lock.link(room, linkKey)
  if (useLoginCode.getState().code !== code) return
  const seal = sealer(lock)
  let giver: { pub: string; welcome: string; secret: Uint8Array<ArrayBuffer> } | null = null
  let used: Promise<boolean> | null = null
  let work: Promise<unknown> = Promise.resolve()
  const through: Line = new Line(room, {
    open: () => {},
    message: (from, sealed) => {
      work = work
        .then(async () => {
          const message = readMessage<LinkMessage>(await lock.open(sealed))
          if (!message || through !== codeLine) return
          if (message.k === 'knock') await knocked(message, from)
          else if (message.k === 'login' && message.to === keys.pub && giver) await given(message, from)
        })
        .catch((err) => console.warn('[kultr] could not sign in with the code', err))
    },
  })
  const knocked = async (message: Knock, from: string) => {
    if (message.id === saved.id) return
    if (!giver) {
      const secret = await loginSecret(keys, message.pub, message.pub, keys.pub, linkKey)
      const welcome: Unsent<Welcome> = { k: 'welcome', to: message.pub, id: saved.id, name: useDevices.getState().name, os: thisOs(), pub: keys.pub }
      giver = { pub: message.pub, welcome: await seal(welcome), secret }
      useLoginCode.setState({ from: message.name.slice(0, 60) })
      // From here on it is up to the person there, however long that takes.
      window.clearTimeout(codeTimer)
    }
    // Anybody else is too late: a code is for one device.
    if (giver.pub === message.pub) through.send(giver.welcome, from)
  }
  const given = async (message: LoginGiven, from: string) => {
    if (!message.box) {
      over('refused')
      return
    }
    const login = readLogin(await openLogin(giver!.secret, room, message.box))
    if (!login) return
    // It asks again until it hears the answer, and the login is tried once.
    used ??= use(login)
    const ok = await used
    through.send(await seal({ k: 'used', to: giver!.pub, ok }), from)
  }
  codeLine = through
  codeTimer = window.setTimeout(() => over('old'), CODE_MS)
}

function over(how: 'refused' | 'old'): void {
  hideLoginCode()
  useLoginCode.setState({ over: how })
}

export function hideLoginCode(): void {
  window.clearTimeout(codeTimer)
  const old = codeLine
  codeLine = null
  // The answer may still be on its way.
  if (old) window.setTimeout(() => old.close(), 5_000)
  useLoginCode.setState({ code: null, from: null, over: null })
}

// ------------------------------------------------- the one that is signed in --

/** This Kultr's own login as another device can use it, or null when there is none to pass on. */
export function ownLogin(): PassedLogin | null {
  const profile = useAuth.getState().activeProfile()
  if (!profile || isLocalProfile(profile) || !profile.username || !profile.password) return null
  const url = profile.serverUrl || location.origin
  return { url, user: profile.username, pass: profile.password, auth: profile.authMode === 'plain' ? 'plain' : 'token', name: profile.label }
}

export interface NewDevice {
  name: string
  os: DeviceOs
  /** Hands the login over: whether the new device could use it, or null when it didn't answer any more. */
  give: (login: PassedLogin) => Promise<boolean | null>
  refuse: () => void
}

/** Finds the device that shows `code`, or null when none answers. */
export async function findNewDevice(code: string): Promise<NewDevice | null> {
  const [{ room, linkKey }, keys] = await Promise.all([doorOfCode(code, 'login'), newKeyPair()])
  const lock = await Lock.link(room, linkKey)
  const seal = sealer(lock)
  let heard: (message: Welcome | LoginUsed) => void = () => {}
  const through: Line = new Line(room, {
    open: () => {},
    message: (_from, sealed) => {
      void lock.open(sealed).then((opened) => {
        const message = readMessage<LinkMessage>(opened)
        if ((message?.k === 'welcome' || message?.k === 'used') && message.to === keys.pub) heard(message)
      })
    },
  })
  /** Says `message` until `wanted` is the answer, or `patience` has run out. */
  const until = <K extends 'welcome' | 'used'>(wanted: K, message: Unsent<LinkMessage>, patience: number) =>
    new Promise<Extract<Welcome | LoginUsed, { k: K }> | null>((resolve) => {
      const speak = () => void seal(message).then((sealed) => through.send(sealed))
      const finish = (found: Extract<Welcome | LoginUsed, { k: K }> | null) => {
        window.clearInterval(again)
        window.clearTimeout(giveUp)
        window.clearInterval(first)
        heard = () => {}
        resolve(found)
      }
      const again = window.setInterval(speak, REPEAT_MS)
      const giveUp = window.setTimeout(() => finish(null), patience)
      // At once when connected, not three seconds later.
      const first = window.setInterval(() => {
        if (!through.isOpen) return
        window.clearInterval(first)
        speak()
      }, 100)
      heard = (answer) => {
        if (answer.k === wanted) finish(answer as Extract<Welcome | LoginUsed, { k: K }>)
      }
    })
  const device = useDevices.getState()
  const welcome = await until('welcome', { k: 'knock', id: saved.id, name: device.name, os: thisOs(), pub: keys.pub }, NOBODY_MS)
  if (!welcome) {
    through.close()
    return null
  }
  return {
    name: welcome.name.slice(0, 60),
    os: welcome.os,
    give: async (login) => {
      const secret = await loginSecret(keys, welcome.pub, keys.pub, welcome.pub, linkKey)
      const answer = await until('used', { k: 'login', to: welcome.pub, box: await sealLogin(secret, room, login) }, USED_MS)
      through.close()
      return answer ? answer.ok : null
    },
    refuse: () => {
      void seal({ k: 'login', to: welcome.pub }).then((sealed) => {
        through.send(sealed)
        window.setTimeout(() => through.close(), 1_000)
      })
    },
  }
}
