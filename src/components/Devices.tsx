import { useEffect, useState, type ReactNode } from 'react'
import { Check, Globe, KeyRound, Laptop, Link2, MonitorSpeaker, Smartphone, Trash2, Volume2 } from 'lucide-react'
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
  useDevices,
  type Device,
} from '@/connect/center'
import { readCode, showCode as spaced, showNumber } from '@/connect/crypto'
import type { DeviceOs } from '@/connect/protocol'
import { isLocalProfile, useAuth } from '@/store/auth'
import { usePlayer } from '@/store/player'
import { Modal, Row, Spinner, Switch } from './ui'
import { t } from '@/i18n'

/** Play on device: the button, the list of devices, letting new ones in, and the settings. */

function OsIcon({ os, size = 18 }: { os: DeviceOs; size?: number }) {
  if (os === 'ios' || os === 'android') return <Smartphone size={size} />
  if (os === 'desktop') return <Laptop size={size} />
  return <Globe size={size} />
}

const openSheet = () => useDevices.setState({ sheetOpen: true })

/** The device being controlled, by name; null while this one plays itself. */
export function useControlled(): { id: string; name: string } | null {
  const id = useDevices((state) => state.controlling)
  const name = useDevices((state) => [...state.devices, ...state.known].find((device) => device.id === state.controlling)?.name)
  return id ? { id, name: name ?? '' } : null
}

export function DevicesButton({ size = 17 }: { size?: number }) {
  const controlled = useControlled()
  const elsewhere = useDevices((state) => state.devices.some((device) => device.state?.p === 'playing'))
  const label = controlled ? t('Playing on %@', controlled.name) : t('Play on device')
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
  // Phones that iOS put to sleep still look connected until they are asked.
  useEffect(() => {
    if (open) lookAround()
  }, [open])
  return (
    <Modal open={open} onClose={close} title={t('Play on device')}>
      {enabled ? (
        <>
          <DeviceList onPicked={close} />
          <Linking />
        </>
      ) : (
        <>
          <p className="devices__text">
            {t('Play music on another device that has Kultr open, and use this one as its remote control: skip, seek, change the volume and the queue from here. Turn it on here and on your other devices.')}
          </p>
          <p className="row__hint">{privacy()}</p>
          <div className="devices__actions">
            <button className="pill pill-accent" onClick={() => setEnabled(true)}>
              {t('Turn on')}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}

const privacy = () =>
  t(
    'Your devices talk through Kultr’s own messenger, which runs at Cloudflare. What they say is encrypted, so only your devices can read it. The messenger only sees that devices connect, when, and from which internet address. Your music and your server’s password never go through it.',
  )

function DeviceList({ onPicked }: { onPicked: () => void }) {
  const { name, phase, devices, known, controlling, busy } = useDevices()
  const playback = usePlayer((state) => state.playback)
  if (phase !== 'ready') return null
  const asleep = known.filter((device) => !devices.some((entry) => entry.id === device.id))
  const pick = async (device: Device) => {
    await playOn(device.id)
    if (useDevices.getState().controlling === device.id) onPicked()
  }
  return (
    <div className="devices__list">
      <DeviceRow
        icon={<MonitorSpeaker size={18} />}
        name={name}
        hint={controlling ? t('This device') : playback === 'playing' ? t('This device, playing') : t('This device')}
        active={!controlling}
        disabled={!controlling || busy !== null}
        onClick={() => {
          void playHere()
          onPicked()
        }}
      />
      {devices.map((device) => {
        const song = device.state?.song
        const playing = device.state?.p === 'playing' || device.state?.p === 'loading'
        return (
          <DeviceRow
            key={device.id}
            icon={<OsIcon os={device.os} />}
            name={device.name}
            hint={song ? (playing ? t('Playing: %@', withArtist(song)) : t('Paused: %@', withArtist(song))) : t('Ready')}
            active={controlling === device.id}
            busy={busy === device.id}
            disabled={busy !== null || controlling === device.id}
            onClick={() => void pick(device)}
          />
        )
      })}
      {asleep.map((device) => (
        <DeviceRow key={device.id} icon={<OsIcon os={device.os} />} name={device.name} hint={t('Kultr isn’t open there')} disabled />
      ))}
      {!devices.length && !asleep.length ? (
        <p className="devices__text">
          {t('No other device yet. Open Kultr on another device and turn on “Play on device” there too. It has to be allowed here once.')}
        </p>
      ) : null}
    </div>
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

/** Where linking stands, and what can be done about it: used in the sheet and in Settings. */
function Linking() {
  const { phase, number, company, unanswered, code } = useDevices()
  const local = useAuth((state) => isLocalProfile(state.activeProfile()))
  const [typing, setTyping] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // A code works while it is on the screen.
  useEffect(() => hideCode, [])
  useEffect(() => {
    if (phase !== 'ready' && phase !== 'unlinked') setTyping(false)
    setConfirming(false)
  }, [phase])

  const codeButtons = (
    <div className="devices__actions">
      {phase === 'ready' || phase === 'unlinked' ? (
        <button className="pill" onClick={() => void showCode()}>
          <Link2 size={14} />
          {t('Show a code')}
        </button>
      ) : null}
      <button className="pill" onClick={() => setTyping(true)}>
        <KeyRound size={14} />
        {t('Enter a code')}
      </button>
    </div>
  )

  if (typing) return <CodeEntry onDone={() => setTyping(false)} />
  switch (phase) {
    case 'off':
      return <p className="row__hint devices__status">{t('Sign in to a server or choose a music folder first.')}</p>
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
              <button className="pill" onClick={() => setTyping(true)}>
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
                {t('On the other device, turn on “Play on device”, choose “Enter a code” and type this. It works for ten minutes, while this stays open.')}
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
              <p className="row__hint">
                {local
                  ? t('Link your devices with a code: show one here and type it in on the other device.')
                  : t('Devices signed in to the same Navidrome account find each other. Link any other device with a code.')}
              </p>
              {codeButtons}
            </>
          )}
        </div>
      )
  }
}

function CodeEntry({ onDone }: { onDone: () => void }) {
  const [typed, setTyped] = useState('')
  const code = readCode(typed)
  return (
    <form
      className="devices__status"
      onSubmit={(event) => {
        event.preventDefault()
        if (!code) return
        void enterCode(code)
        onDone()
      }}
    >
      <p className="devices__text">{t('Type the code the other device shows under “Play on device”.')}</p>
      <input
        className="field-input devices__code"
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={20}
        value={typed}
        placeholder="XXXX-XXXX-XXXX"
        aria-label={t('Code')}
        onChange={(event) => setTyped(event.target.value.toUpperCase())}
      />
      <div className="devices__actions">
        <button type="button" className="pill" onClick={onDone}>
          {t('Cancel')}
        </button>
        <button type="submit" className="pill pill-accent" disabled={!code}>
          {t('Link')}
        </button>
      </div>
    </form>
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
            {t('“%@” wants to be linked for “Play on device”. Your devices can then see what the others play and control them. Allow it only if it is yours and shows this number:', request.name)}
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
        {t('A device let this one in for “Play on device”. Say yes only if you pressed “Allow” there yourself, and it showed this number:')}
      </p>
      {number ? <p className="devices__number">{showNumber(number)}</p> : null}
    </Modal>
  )
}

// ---------------------------------------------------------------- settings --

export function DevicesSettings() {
  const { enabled, name, devices, known, phase } = useDevices()
  const [draft, setDraft] = useState(name)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => setDraft(name), [name])
  return (
    <>
      <Row label={t('Play on device')} hint={privacy()}>
        <Switch checked={enabled} onChange={setEnabled} label={t('Play on device')} />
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
          <Linking />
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
