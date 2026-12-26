import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import { create } from 'zustand'
import { Check, Globe, KeyRound, Laptop, Link2, MonitorSpeaker, QrCode, Smartphone, Trash2, Volume2, X } from 'lucide-react'
import {
  answer,
  askAgain,
  confirmLink,
  enterCode,
  hideCode,
  lookAround,
  playHere,
  playOn,
  removeDevice,
  rename,
  setEnabled,
  showCode,
  startOver,
  toast,
  useDevices,
  type Device,
} from '@/connect/center'
import { addressOfCode, canEncrypt, readCode, showCode as spaced, showNumber } from '@/connect/crypto'
import { findNewDevice, ownLogin, type NewDevice } from '@/connect/login'
import { disconnect, enterVisitCode, hideVisitCode, showVisitCode } from '@/connect/visits'
import type { DeviceOs, PassedLogin } from '@/connect/protocol'
import { spokenAddress } from '@/lib/serverAddress'
import { isLocalProfile, useAuth } from '@/store/auth'
import { usePlayer } from '@/store/player'
import { artUrl } from '@/lib/artwork'
import { Art, Modal, Row, Spinner, Switch } from './ui'
import { t } from '@/i18n'

/** Konnekt: the button, the list of devices, letting new ones in, and the settings. */

function OsIcon({ os, size = 18 }: { os: DeviceOs; size?: number }) {
  if (os === 'ios' || os === 'android') return <Smartphone size={size} />
  if (os === 'desktop') return <Laptop size={size} />
  return <Globe size={size} />
}

const openSheet = () => useDevices.setState({ sheetOpen: true })

/** What is typed into "Enter a code", or null while that isn't open. */
const useEntry = create<{ typed: string | null }>(() => ({ typed: null }))
const enter = (typed: string | null) => useEntry.setState({ typed })

/** Opens the list with "Enter a code", for someone who came for that. */
export function openCodeEntry(typed = ''): void {
  enter(typed)
  openSheet()
}

/**
 * A phone's camera opens Kultr with the code in the address. It is taken out
 * of there and shown, not used at once: anybody can make a link, and the
 * click that says yes is also what lets the browser play.
 */
export function takeCodeFromAddress(): void {
  const code = readCode(window.location.hash)
  if (!code) return
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  openCodeEntry(spaced(code.code))
}

/** The device being controlled, by name; null while this one plays itself. */
export function useControlled(): { id: string; name: string } | null {
  const id = useDevices((state) => state.controlling)
  const name = useDevices(
    (state) =>
      [...state.devices, ...state.known].find((device) => device.id === state.controlling)?.name ?? state.visits.find((visit) => visit.id === state.controlling)?.peer.name,
  )
  return id ? { id, name: name ?? '' } : null
}

export function DevicesButton({ size = 17 }: { size?: number }) {
  const controlled = useControlled()
  const elsewhere = useDevices((state) => state.devices.some((device) => device.state?.p === 'playing'))
  const label = controlled ? t('Playing on %@', controlled.name) : t('Konnekt')
  return (
    <button className="iconbtn devices__button" data-active={Boolean(controlled)} data-elsewhere={!controlled && elsewhere} aria-label={label} title={label} onClick={openSheet}>
      <MonitorSpeaker size={size} />
    </button>
  )
}

/** "Playing on iPhone", in the player bar and the full player. */
export function PlayingOn({ compact }: { compact?: boolean }) {
  const controlled = useControlled()
  if (!controlled) return null
  return (
    <button className="badge devices__on" data-tone="accent" data-compact={compact} title={t('Playing on %@', controlled.name)} onClick={openSheet}>
      <MonitorSpeaker size={12} />
      <span>{compact ? controlled.name : t('Playing on %@', controlled.name)}</span>
    </button>
  )
}

// ------------------------------------------------------------------- sheet --

export function DevicesSheet() {
  const open = useDevices((state) => state.sheetOpen)
  const enabled = useDevices((state) => state.enabled)
  // A click on "Allow this device?", which lies over this, isn't one beside it.
  const close = () => {
    const { requests, phase } = useDevices.getState()
    if (!requests.length && phase !== 'confirming') useDevices.setState({ sheetOpen: false })
  }
  const typing = useEntry((state) => state.typed !== null)
  const visitCode = useDevices((state) => state.visitCode)
  // Phones that iOS put to sleep still look connected until they are asked.
  useEffect(() => {
    if (open) lookAround()
    else {
      enter(null)
      // A code works while it is on the screen.
      hideVisitCode()
    }
  }, [open])
  return (
    <Modal open={open} onClose={close} title={t('Konnekt')}>
      <div className="devices__switch">
        <span>
          <span className="row__label">{enabled ? t('Konnekt is on') : t('Konnekt is off')}</span>
          {enabled ? <SwitchHint /> : null}
        </span>
        <Switch checked={enabled} onChange={setEnabled} label={t('Konnekt')} />
      </div>
      {typing ? (
        <CodeEntry
          onDone={(connected) => {
            enter(null)
            // Nothing else to do here for somebody who came to hear.
            if (connected && !useAuth.getState().activeProfile()) close()
          }}
        />
      ) : visitCode ? (
        <VisitCode code={visitCode} />
      ) : enabled ? (
        <>
          <MyDevices onPicked={close} />
          <SharedDevices onPicked={close} />
        </>
      ) : (
        <>
          <p className="devices__text">
            {t('Play music on another device that has Kultr open, and use this one as its remote control: skip, seek, change the volume and the queue from here. Turn it on here and on your other devices.')}
          </p>
          <p className="row__hint">{privacy()}</p>
          <div className="devices__actions">
            <button className="pill" onClick={() => enter('')}>
              <KeyRound size={14} />
              {t('Enter a code')}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}

function SwitchHint() {
  const visiting = useDevices((state) => state.visits.length > 0)
  return visiting ? <span className="row__hint">{t('Turning it off disconnects shared devices.')}</span> : null
}

const privacy = () =>
  t(
    'Your devices talk through Kultr’s own messenger, which runs at Cloudflare. What they say is encrypted, so only your devices can read it. The messenger only sees that devices connect, when, and from which internet address. Your music never goes through it, and your server’s password only when you sign a new device in with a code, locked for that device alone.',
  )

const songOf = (device: Device): string => {
  const song = device.state?.song
  if (!song) return t('Ready')
  const playing = device.state?.p === 'playing' || device.state?.p === 'loading'
  return playing ? t('Playing: %@', withArtist(song)) : t('Paused: %@', withArtist(song))
}

/** A device to pick: the music moves there, or this one becomes its remote control. */
function Pick({ device, onPicked }: { device: Device; onPicked: () => void }) {
  const { controlling, busy } = useDevices()
  return (
    <DeviceRow
      icon={<OsIcon os={device.os} />}
      name={device.name}
      hint={songOf(device)}
      active={controlling === device.id}
      busy={busy === device.id}
      disabled={busy !== null || controlling === device.id}
      onClick={() =>
        void playOn(device.id).then(() => {
          if (useDevices.getState().controlling === device.id) onPicked()
        })
      }
    />
  )
}

function MyDevices({ onPicked }: { onPicked: () => void }) {
  const { name, devices, known, controlling, busy, phase } = useDevices()
  const playback = usePlayer((state) => state.playback)
  // There is no such device then: another tab is it, or nobody can be.
  if (phase === 'insecure' || phase === 'elsewhere') return <Linking />
  const mine = devices.filter((device) => device.visit === null)
  const asleep = known.filter((device) => !mine.some((entry) => entry.id === device.id))
  return (
    <section className="devices__group" aria-labelledby="my-devices">
      <h3 id="my-devices">{t('My devices')}</h3>
      <div className="devices__list">
        <DeviceRow
          icon={<MonitorSpeaker size={18} />}
          name={name}
          hint={!controlling && playback === 'playing' ? t('This device, playing') : t('This device')}
          active={!controlling}
          busy={controlling !== null && busy !== null && !devices.some((device) => device.id === busy)}
          disabled={!controlling || busy !== null}
          onClick={() => void playHere().then(onPicked)}
        />
        {mine.map((device) => (
          <Pick key={device.id} device={device} onPicked={onPicked} />
        ))}
        {phase === 'ready'
          ? asleep.map((device) => <DeviceRow key={device.id} icon={<OsIcon os={device.os} />} name={device.name} hint={t('Kultr isn’t open there')} disabled />)
          : null}
      </div>
      <Linking alone={!mine.length && !asleep.length} />
    </section>
  )
}

/** Devices that aren't the person's own, connected with a code until one of the two ends it. */
function SharedDevices({ onPicked }: { onPicked: () => void }) {
  const { devices, visits, phase } = useDevices()
  if (phase === 'insecure' || phase === 'elsewhere') return null
  return (
    <section className="devices__group" aria-labelledby="shared-devices">
      <h3 id="shared-devices">{t('Shared devices')}</h3>
      {visits.length ? (
        <div className="devices__list">
          {visits.map((visit) => {
            const device = devices.find((entry) => entry.visit === visit.id)
            return (
              <div className="devices__shared" key={visit.id}>
                {device ? (
                  <Pick device={device} onPicked={onPicked} />
                ) : (
                  <DeviceRow
                    icon={<OsIcon os={visit.peer.os} />}
                    name={visit.peer.name}
                    hint={visit.asleep ? t('Kultr isn’t open there right now') : t('Connecting…')}
                    disabled
                  />
                )}
                <button className="iconbtn" aria-label={t('Disconnect %@', visit.peer.name)} title={t('Disconnect')} onClick={() => disconnect(visit.id)}>
                  <X size={16} />
                </button>
              </div>
            )
          })}
        </div>
      ) : null}
      <div className="devices__status">
        {visits.length ? null : (
          <p className="row__hint">
            {t('Play your music on somebody else’s device, or theirs on this one. One of you shows a code, the other scans it or types it in. It works on other networks too, and nobody needs the other’s login.')}
          </p>
        )}
        <div className="devices__actions">
          <button className="pill" onClick={() => void showVisitCode()}>
            <QrCode size={14} />
            {t('Show a code')}
          </button>
          <button className="pill" onClick={() => enter('')}>
            <KeyRound size={14} />
            {t('Enter a code')}
          </button>
        </div>
      </div>
    </section>
  )
}

function VisitCode({ code }: { code: string }) {
  return (
    <div className="devices__status">
      <p className="devices__text">
        {t('On the other device, scan this, or open Konnekt in Kultr, choose “Enter a code” and type it. It works once, for ten minutes, while this stays open.')}
      </p>
      <Qr text={addressOfCode(code)} label={t('QR code')} />
      <p className="devices__number devices__number--code">{spaced(code)}</p>
      <div className="devices__actions">
        <button className="pill" onClick={hideVisitCode}>
          {t('Done')}
        </button>
      </div>
    </div>
  )
}

/** Dark on white in every theme: not every camera reads it the other way round. */
export function Qr({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    const count = qr.getModuleCount()
    let drawn = ''
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (qr.isDark(row, col)) drawn += `M${col + 4} ${row + 4}h1v1h-1z`
    return { size: count + 8, path: drawn }
  }, [text])
  return (
    <svg className="devices__qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#1c1a17" />
    </svg>
  )
}

const withArtist = (song: { t: string; a?: string }): string => (song.a ? `${song.t} · ${song.a}` : song.t)

function DeviceRow({
  icon,
  name,
  hint,
  active,
  busy,
  disabled,
  onClick,
}: {
  icon: ReactNode
  name: string
  hint: string
  active?: boolean
  busy?: boolean
  disabled?: boolean
  onClick?: () => void
}) {
  return (
    <button className="devices__row" data-active={active} disabled={disabled} onClick={onClick}>
      {icon}
      <span className="devices__name">
        <span>{name}</span>
        <span className="row__hint">{hint}</span>
      </span>
      {busy ? <Spinner /> : active ? <Volume2 size={16} /> : null}
    </button>
  )
}

// ----------------------------------------------------------------- linking --

/** Where linking the person's own devices stands, and what can be done about it: used in the sheet and in Settings. */
function Linking({ alone }: { alone?: boolean }) {
  const { phase, number, company, unanswered, code } = useDevices()
  const local = useAuth((state) => isLocalProfile(state.activeProfile()))
  const [confirming, setConfirming] = useState(false)
  // A code works while it is on the screen.
  useEffect(() => hideCode, [])
  useEffect(() => {
    setConfirming(false)
  }, [phase])

  switch (phase) {
    case 'off':
      return <p className="row__hint devices__status">{t('To link your own devices, sign in to a server or choose a music folder first.')}</p>
    case 'insecure':
      return (
        <p className="row__hint devices__status">
          {t('This page is open over plain http, where browsers don’t allow encryption. Open Kultr over https, or use the desktop app.')}
        </p>
      )
    case 'elsewhere':
      return <p className="row__hint devices__status">{t('Kultr is open in another tab of this browser. That tab is the device; close it to use this one.')}</p>
    case 'connecting':
      return (
        <p className="row__hint devices__status">
          <Spinner /> {t('Connecting…')}
        </p>
      )
    case 'offline':
      return <p className="row__hint devices__status">{t('No connection to the other devices right now. Kultr keeps trying.')}</p>
    case 'asking':
      return (
        <div className="devices__status">
          <p className="devices__text">
            {number
              ? t('One of your linked devices has to let this one in. Kultr asks there now; allow it if it shows this number:')
              : unanswered
                ? t('Your linked devices don’t answer. This works once Kultr is up to date on them too.')
                : company
                  ? t('Asking your linked devices…')
                  : t('One of your linked devices has to let this one in. Open Kultr there.')}
          </p>
          {number ? <p className="devices__number">{showNumber(number)}</p> : null}
          {confirming ? (
            <>
              <p className="devices__text">{t('Start a new group with only this device? Your other devices will have to be allowed here again.')}</p>
              <div className="devices__actions">
                <button className="pill" onClick={() => setConfirming(false)}>
                  {t('Cancel')}
                </button>
                <button className="pill pill-accent" onClick={() => void startOver()}>
                  {t('Start new')}
                </button>
              </div>
            </>
          ) : (
            <div className="devices__actions">
              {local ? null : (
                <button className="pill" onClick={() => setConfirming(true)}>
                  {t('I don’t have those devices any more')}
                </button>
              )}
              <button className="pill" onClick={() => openCodeEntry()}>
                <KeyRound size={14} />
                {t('Enter a code')}
              </button>
            </div>
          )}
        </div>
      )
    case 'confirming':
      return <p className="row__hint devices__status">{t('One of your devices let this one in.')}</p>
    case 'denied':
      return (
        <div className="devices__status">
          <p className="devices__text">{t('This device was not allowed.')}</p>
          <div className="devices__actions">
            <button className="pill" onClick={askAgain}>
              {t('Ask again')}
            </button>
          </div>
        </div>
      )
    case 'unlinked':
    case 'ready':
      return (
        <div className="devices__status">
          {code ? (
            <>
              <p className="devices__text">
                {t('On your other device, turn on Konnekt, choose “Enter a code” and type this. It links the two for good. It works for ten minutes, while this stays open.')}
              </p>
              <p className="devices__number devices__number--code">{spaced(code)}</p>
              <div className="devices__actions">
                <button className="pill" onClick={hideCode}>
                  {t('Done')}
                </button>
              </div>
            </>
          ) : (
            <>
              {alone === false ? null : (
                <p className="row__hint">
                  {local
                    ? t('No other device yet. Turn on Konnekt on your other devices too, and link them with a code.')
                    : t('No other device yet. Turn on Konnekt on your other devices too: those signed in to the same Navidrome account find each other. Any other one is linked with a code.')}
                </p>
              )}
              <div className="devices__actions">
                <button className="pill" onClick={() => void showCode()}>
                  <Link2 size={14} />
                  {t('Link a device of yours')}
                </button>
              </div>
            </>
          )}
        </div>
      )
  }
}

/** For every kind of code: how long it is says which one it is. */
function CodeEntry({ onDone }: { onDone: (connected: boolean) => void }) {
  const typed = useEntry((state) => state.typed ?? '')
  const knocking = useDevices((state) => state.knocking)
  const signedIn = useAuth((state) => state.activeProfile() !== null)
  const [looking, setLooking] = useState(false)
  const [waiting, setWaiting] = useState<NewDevice | null>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const entry = readCode(typed)
  const login = entry?.kind === 'login' ? ownLogin() : null
  const busy = knocking || looking
  const usable = entry !== null && (entry.kind === 'visit' || (entry.kind === 'link' ? signedIn : login !== null && canEncrypt()))

  const submit = async () => {
    if (!entry || !usable || busy) return
    if (entry.kind === 'link') {
      void enterCode(entry.code)
      onDone(false)
    } else if (entry.kind === 'visit') {
      if (await enterVisitCode(entry.code)) onDone(true)
    } else {
      setLooking(true)
      const device = await findNewDevice(entry.code)
      setLooking(false)
      if (device && !here.current) device.refuse()
      else if (device) setWaiting(device)
      else toast(t('No device answered to this code. Check it, and that the other device still shows it.'), 'warning')
    }
  }
  if (waiting && login) return <PassLogin device={waiting} login={login} onDone={() => onDone(false)} />
  return (
    <form
      className="devices__status"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <p className="devices__text">{t('Type the code the other device shows.')}</p>
      <input
        className="field-input devices__code"
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={80}
        value={typed}
        disabled={busy}
        placeholder="XXXX-XXXX"
        aria-label={t('Code')}
        onChange={(event) => enter(event.target.value.toUpperCase())}
      />
      {entry?.kind === 'link' && !signedIn ? (
        <p className="row__hint">{t('This code links your own devices. Sign in to a server or choose a music folder first.')}</p>
      ) : entry?.kind === 'visit' ? (
        <p className="row__hint">
          {t('Both devices can then play their music on the other one and control what plays there, until one of you disconnects. For the music itself the two may connect directly, and then see each other’s internet address.')}
        </p>
      ) : entry?.kind === 'login' ? (
        <p className="row__hint">
          {!login
            ? t('This code signs a new device in. This Kultr isn’t signed in to a server itself, so it has no login to pass on.')
            : canEncrypt()
              ? t('This code signs a new device in with your login. You are asked before it gets it.')
              : t('This page is open over plain http, where browsers don’t allow encryption. Open Kultr over https, or use the desktop app.')}
        </p>
      ) : null}
      <div className="devices__actions">
        <button type="button" className="pill" onClick={() => onDone(false)}>
          {t('Cancel')}
        </button>
        <button type="submit" className="pill pill-accent" disabled={!usable || busy}>
          {busy ? <Spinner /> : null}
          {busy ? t('Connecting…') : entry?.kind === 'link' ? t('Link') : entry?.kind === 'login' ? t('Continue') : t('Connect')}
        </button>
      </div>
    </form>
  )
}

/** "Sign in “iPhone”?": the login only leaves this device after a yes. */
function PassLogin({ device, login, onDone }: { device: NewDevice; login: PassedLogin; onDone: () => void }) {
  const [giving, setGiving] = useState(false)
  const answered = useRef(false)
  // Closing the window is a no, too. Said a moment later, because React may
  // take this away only to bring it straight back.
  const leaving = useRef(0)
  useEffect(() => {
    window.clearTimeout(leaving.current)
    return () => {
      leaving.current = window.setTimeout(() => {
        if (!answered.current) device.refuse()
      })
    }
  }, [device])
  const host = spokenAddress(login.url)
  const give = async () => {
    answered.current = true
    setGiving(true)
    const ok = await device.give(login)
    if (ok) toast(t('“%@” is signed in.', device.name), 'success')
    else if (ok === false) toast(t('“%@” got your login, but couldn’t sign in to %@ with it.', device.name, host), 'warning')
    else toast(t('“%@” doesn’t answer any more.', device.name), 'warning')
    onDone()
  }
  return (
    <div className="devices__status">
      <p className="devices__text">
        <strong>{t('Sign in “%@”?', device.name)}</strong>
      </p>
      <p className="devices__text">{t('It gets your login for %@ and stays signed in. Say yes only if it is your own device and you have it in front of you.', host)}</p>
      <div className="devices__actions">
        <button type="button" className="pill" disabled={giving} onClick={onDone}>
          {t('No')}
        </button>
        <button type="button" className="pill pill-accent" disabled={giving} onClick={() => void give()}>
          {giving ? <Spinner /> : <Check size={14} />}
          {giving ? t('Signing in…') : t('Yes, sign it in')}
        </button>
      </div>
    </div>
  )
}

/** What there is to see on a device that is signed in to nothing and connected with a code. */
export function GuestPage({ onSignIn }: { onSignIn: () => void }) {
  const visits = useDevices((state) => state.visits)
  const names = visits.map((visit) => visit.peer.name).join(', ')
  const song = usePlayer((state) => state.queue[state.index])
  return (
    <div className="devices__guest">
      {song ? (
        <>
          <Art className="devices__art" src={artUrl(song, 512)} alt={song.album ?? song.title} />
          <h1>{song.title}</h1>
          <p className="devices__text">{[song.artist, song.album].filter(Boolean).join(' · ')}</p>
          <p className="row__hint">{t('Connected with %@', names)}</p>
        </>
      ) : (
        <>
          <MonitorSpeaker size={44} strokeWidth={1.4} />
          <h1>{t('Connected with %@', names)}</h1>
          <p className="devices__text">{t('Pick this device under Konnekt over there, and the music plays here. Keep Kultr open.')}</p>
        </>
      )}
      <div className="devices__actions">
        <button className="pill pill-accent" onClick={openSheet}>
          <MonitorSpeaker size={14} />
          {t('Konnekt')}
        </button>
        <button className="pill" onClick={onSignIn}>
          {t('Sign in to a server')}
        </button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------- letting in --

/** "Allow this device?", wherever Kultr is at the moment. */
export function AllowDevice() {
  const request = useDevices((state) => state.requests[0])
  return (
    <Modal
      open={Boolean(request)}
      onClose={() => request && void answer(request.q, false)}
      title={t('Allow this device?')}
      footer={
        <>
          <button className="pill" onClick={() => request && void answer(request.q, false)}>
            {t('Don’t allow')}
          </button>
          <button className="pill pill-accent" onClick={() => request && void answer(request.q, true)}>
            <Check size={14} />
            {t('Allow')}
          </button>
        </>
      }
    >
      {request ? (
        <>
          <p className="devices__text">
            {t('“%@” wants to be linked for Konnekt. Your devices can then see what the others play and control them. Allow it only if it is yours and shows this number:', request.name)}
          </p>
          <p className="devices__number">{showNumber(request.number)}</p>
        </>
      ) : null}
    </Modal>
  )
}

/** "Did you just allow this device?", on the one that was let in. */
export function ConfirmLink() {
  const open = useDevices((state) => state.phase === 'confirming')
  const number = useDevices((state) => state.number)
  return (
    <Modal
      open={open}
      onClose={() => void confirmLink(false)}
      title={t('Did you just allow this device?')}
      footer={
        <>
          <button className="pill" onClick={() => void confirmLink(false)}>
            {t('No')}
          </button>
          <button className="pill pill-accent" onClick={() => void confirmLink(true)}>
            <Check size={14} />
            {t('Yes, link it')}
          </button>
        </>
      }
    >
      <p className="devices__text">
        {t('A device let this one in for Konnekt. Say yes only if you pressed “Allow” there yourself, and it showed this number:')}
      </p>
      {number ? <p className="devices__number">{showNumber(number)}</p> : null}
    </Modal>
  )
}

// ---------------------------------------------------------------- settings --

export function DevicesSettings() {
  const { enabled, name, devices, known, phase, visits } = useDevices()
  const [draft, setDraft] = useState(name)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => setDraft(name), [name])
  return (
    <>
      <Row label={t('Konnekt')} hint={privacy()}>
        <Switch checked={enabled} onChange={setEnabled} label={t('Konnekt')} />
      </Row>
      {enabled ? (
        <>
          <Row label={t('Name of this device')} hint={t('What your other devices call it.')} wrap>
            <input
              className="field-input"
              value={draft}
              maxLength={60}
              aria-label={t('Name of this device')}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => rename(draft)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </Row>
          {phase === 'ready'
            ? known.map((device) => (
                <Row
                  key={device.id}
                  label={device.name}
                  hint={devices.some((entry) => entry.id === device.id) ? t('Connected') : t('Kultr isn’t open there')}
                >
                  <button className="pill pill-icon" aria-label={t('Remove %@', device.name)} title={t('Remove this device')} onClick={() => setRemoving(device)}>
                    <Trash2 size={14} />
                  </button>
                </Row>
              ))
            : null}
          <Linking alone={!known.length} />
          <Row label={t('Shared devices')} hint={t('Somebody else’s devices, connected with a code until one of you disconnects.')}>
            <button className="pill" onClick={openSheet}>
              {t('Open Konnekt')}
            </button>
          </Row>
          {visits.map((visit) => (
            <Row key={visit.id} label={visit.peer.name} hint={visit.here ? t('Connected') : t('Kultr isn’t open there right now')}>
              <button className="pill pill-icon" aria-label={t('Disconnect %@', visit.peer.name)} title={t('Disconnect')} onClick={() => disconnect(visit.id)}>
                <X size={14} />
              </button>
            </Row>
          ))}
        </>
      ) : null}
      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t('Remove %@?', removing?.name ?? '')}
        footer={
          <>
            <button className="pill" onClick={() => setRemoving(null)}>
              {t('Cancel')}
            </button>
            <button
              className="pill pill-accent"
              onClick={() => {
                if (removing) void removeDevice(removing.id)
                setRemoving(null)
              }}
            >
              {t('Remove')}
            </button>
          </>
        }
      >
        <p className="devices__text">
          {t('It can’t see or control your other devices any more. Devices that don’t have Kultr open right now have to be allowed once more.')}
        </p>
      </Modal>
    </>
  )
}
