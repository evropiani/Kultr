import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, ChevronDown, HardDrive, MonitorSpeaker, Server } from 'lucide-react'
import { describeError, NetworkError } from '@/api/subsonic'
import { findServer, serverHere, type FoundServer } from '@/api/findServer'
import { openCodeEntry, Qr } from '@/components/Devices'
import { LocalMusicChooser } from '@/components/LocalMusic'
import { LoginWelcome } from '@/components/LoginWelcome'
import { KMark } from '@/components/StartScreen'
import { Spinner, Switch } from '@/components/ui'
import { addressOfLoginCode, canEncrypt, showCode } from '@/connect/crypto'
import { hideLoginCode, showLoginCode, useLoginCode } from '@/connect/login'
import type { PassedLogin } from '@/connect/protocol'
import { isPlain, serverKind, serverVersion, spokenAddress } from '@/lib/serverAddress'
import { desktop } from '@/local/folders'
import { hostLabel, isLocalProfile, profileName, useAuth } from '@/store/auth'
import { t } from '@/i18n'

type StepName = 'server' | 'user' | 'password' | 'code'

/**
 * Signing in: one card that grows. It asks for one thing at a time, and what
 * is settled stays above as a line that can be changed. The server is asked
 * for a sign of life before anybody types a password.
 */
export function Login() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  // Reached from Settings → Add a server, so do not bounce back just because
  // another server is already connected.
  const adding = params.get('add') === '1'
  const auth = useAuth()
  const lockedServer = import.meta.env.VITE_LOCK_SERVER === '1'
  const presetServer = import.meta.env.VITE_NAVIDROME_URL ?? ''
  // The desktop app is never on the same address as Navidrome.
  const inDesktop = Boolean(desktop())

  const [step, setStep] = useState<StepName>(lockedServer ? 'user' : 'server')
  const [serverUrl, setServerUrl] = useState(presetServer)
  const [found, setFound] = useState<FoundServer | null>(lockedServer ? { url: presetServer } : null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [label, setLabel] = useState('')
  const [remember, setRemember] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [plainAuth, setPlainAuth] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ step: StepName; text: string; unreachable?: boolean } | null>(null)
  const [local, setLocal] = useState(false)
  const [welcome, setWelcome] = useState<string | null>(null)
  /** Set while this page itself signs in: it says welcome before it leaves. */
  const own = useRef(false)

  const leave = () => navigate('/', { replace: true })

  useEffect(() => {
    if (!adding && !own.current && auth.status === 'connected') navigate('/', { replace: true })
  }, [adding, auth.status, navigate])

  // Served from the same address as Navidrome, there is nothing to ask.
  const touched = useRef(false)
  useEffect(() => {
    if (lockedServer || presetServer || inDesktop || adding) return
    void serverHere().then((server) => {
      if (!server || touched.current) return
      setFound(server)
      setStep((now) => (now === 'server' ? 'user' : now))
    })
  }, [adding, inDesktop, lockedServer, presetServer])

  const go = (next: StepName) => {
    setError(null)
    setStep(next)
  }

  const signIn = async (login: PassedLogin & { remember: boolean }): Promise<boolean> => {
    own.current = true
    const ok = await auth.login({
      serverUrl: login.url,
      username: login.user,
      password: login.pass,
      authMode: login.auth ?? 'token',
      label: login.name,
      remember: login.remember,
    })
    if (ok) setWelcome(login.user)
    else own.current = false
    return ok
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)
    if (step === 'server') {
      if (inDesktop && !serverUrl.trim()) {
        setError({ step, text: t('Type your server’s address.') })
        return
      }
      setBusy(true)
      try {
        setFound(await findServer(serverUrl))
        setStep('user')
      } catch (err) {
        setError({ step, text: describeError(err), unreachable: err instanceof NetworkError && err.cause !== undefined })
      } finally {
        setBusy(false)
      }
    } else if (step === 'user') {
      if (username.trim()) setStep('password')
      else setError({ step, text: t('Type your username.') })
    } else if (step === 'password') {
      setBusy(true)
      const ok = await signIn({ url: found?.url ?? serverUrl, user: username.trim(), pass: password, auth: plainAuth ? 'plain' : 'token', name: label, remember })
      setBusy(false)
      if (!ok) setError({ step, text: useAuth.getState().error ?? t('Unknown error') })
    }
  }

  if (welcome !== null) {
    return (
      <div className="login">
        <LoginWelcome name={welcome} onDone={leave} />
      </div>
    )
  }

  const problem = (at: StepName) =>
    error?.step === at ? (
      <p className="login__problem" role="alert">
        {error.text}
      </p>
    ) : null
  const code = lockedServer || !canEncrypt() ? null : (
    <button type="button" className="login__text" onClick={() => go('code')}>
      {t('Signed in on another device? Use a code')}
    </button>
  )
  const first = step === 'server' || (lockedServer && step === 'user')

  return (
    <div className="login">
      <KMark className="login__mark" />
      <h1 className="login__title">{adding ? t('Add a library') : t('Sign in to Kultr')}</h1>
      <form className="login__card login__steps glass glass-strong" onSubmit={(event) => void submit(event)} noValidate>
        {lockedServer ? null : (
          <Step
            open={step === 'server'}
            focus="server"
            done={step !== 'server' && step !== 'code' && found ? { text: spokenAddress(found.url) || location.host, hint: aboutServer(found) } : null}
            onChange={() => go('server')}
          >
            <h2>{t('What’s your server’s address?')}</h2>
            <div className="field">
              <input
                id="server"
                name="url"
                value={serverUrl}
                placeholder="music.example.com"
                aria-label={t('Server address')}
                autoComplete="url"
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => {
                  touched.current = true
                  setServerUrl(event.target.value)
                }}
              />
            </div>
            {problem('server')}
            {error?.unreachable && !inDesktop ? (
              <p className="login__hint">
                {t(
                  'In a browser the server also has to allow it. Navidrome does; behind a reverse proxy it can be blocked. The install guide shows how to put Kultr and Navidrome on the same address.',
                )}
              </p>
            ) : null}
            <Go busy={busy} doing={t('Looking for it…')}>
              {t('Continue')}
            </Go>
            {code}
          </Step>
        )}

        <Step
          open={step === 'user'}
          focus="username"
          done={step === 'password' ? { text: username.trim(), hint: t('Username') } : null}
          onChange={() => go('user')}
        >
          <h2>{t('Who’s listening?')}</h2>
          <div className="field">
            <input
              id="username"
              name="username"
              value={username}
              placeholder={t('Username')}
              aria-label={t('Username')}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          {problem('user')}
          <Go busy={busy}>{t('Continue')}</Go>
        </Step>

        <Step open={step === 'password'} focus="password" done={null}>
          <h2>{t('Your password')}</h2>
          <div className="field">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              placeholder={t('Password')}
              aria-label={t('Password')}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
            />
            <button type="button" className="login__text" aria-label={showPassword ? t('Hide password') : t('Show password')} onClick={() => setShowPassword((value) => !value)}>
              {showPassword ? t('Hide') : t('Show')}
            </button>
          </div>
          {problem('password')}
          <Go busy={busy} doing={t('Signing in…')}>
            {t('Sign in')}
          </Go>
          <div className="login__switch">
            <span>
              {t('Stay signed in')}
              <small>
                {remember
                  ? t('Your password stays on this device and is only ever sent to your own server.')
                  : t('Your password is forgotten when you close Kultr.')}
              </small>
            </span>
            <Switch checked={remember} onChange={setRemember} label={t('Stay signed in')} />
          </div>
          <button type="button" className="login__more" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}>
            {t('Advanced options')}
            <ChevronDown size={14} />
          </button>
          {advanced ? (
            <div className="login__advanced">
              <div className="field">
                <input
                  id="label"
                  name="label"
                  value={label}
                  placeholder={t('Name for this server, optional')}
                  aria-label={t('Name for this server, optional')}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
              <div className="login__switch">
                <span>
                  {t('Send the password in plain form')}
                  <small>{t('Only needed if your server has token authentication disabled. Use HTTPS if you turn this on.')}</small>
                </span>
                <Switch checked={plainAuth} onChange={setPlainAuth} label={t('Plain password')} />
              </div>
            </div>
          ) : null}
        </Step>

        <Step open={step === 'code'} done={null}>
          {step === 'code' ? <SignInCode onLogin={(login) => signIn({ ...login, remember: true })} onPassword={() => go('server')} /> : null}
        </Step>
      </form>

      {first ? (
        <div className="login__others">
          {auth.profiles.length > 0 ? (
            <section className="login__profiles" aria-label={t('Saved libraries')}>
              <h2>{t('Saved libraries')}</h2>
              {auth.profiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  className="login__profile"
                  onClick={async () => {
                    if (await auth.switchProfile(profile.id)) {
                      leave()
                      return
                    }
                    if (isLocalProfile(profile)) return
                    // Its password isn't here any more, or doesn't work.
                    touched.current = true
                    setServerUrl(profile.serverUrl)
                    setFound({ url: profile.serverUrl })
                    setUsername(profile.username)
                    setLabel(profile.label === hostLabel(profile.serverUrl) ? '' : profile.label)
                    const text = useAuth.getState().error
                    const next = profile.username ? 'password' : 'user'
                    setStep(next)
                    setError(text ? { step: next, text } : null)
                  }}
                >
                  {isLocalProfile(profile) ? <HardDrive size={16} /> : <Server size={16} />}
                  <span>
                    {profileName(profile)}
                    <small>{isLocalProfile(profile) ? t('Music on this computer') : profile.username}</small>
                  </span>
                </button>
              ))}
            </section>
          ) : null}
          {lockedServer ? null : (
            <section>
              <button type="button" className="login__other" aria-expanded={local} onClick={() => setLocal((value) => !value)}>
                <HardDrive size={16} />
                <span>{t('No server? Play the music on this computer')}</span>
                <ChevronDown size={15} />
              </button>
              {local ? (
                <div className="login__local">
                  <p className="login__hint">
                    {t(
                      'Kultr works without Navidrome too. Point it at the folder your music is in and it builds the library from the files: albums, artists, covers, lyrics, favourites, playlists and play counts, all kept on this computer.',
                    )}
                  </p>
                  <LocalMusicChooser onReady={leave} />
                </div>
              ) : null}
            </section>
          )}
          <button type="button" className="login__other" onClick={() => openCodeEntry()}>
            <MonitorSpeaker size={16} />
            <span>{t('Hear music from somebody else’s Kultr')}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}

function aboutServer(server: FoundServer): string {
  const version = serverVersion(server.version)
  const kind = server.type || version ? serverKind(server.type) : t('Server')
  const about = version ? t('%@, version %@', kind, version) : kind
  return isPlain(server.url) ? `${about} · ${t('not encrypted')}` : about
}

/** One question of the card, or what it was answered with. */
function Step({
  open,
  done,
  onChange,
  focus,
  children,
}: {
  open: boolean
  done: { text: string; hint: string } | null
  onChange?: () => void
  /** The id of the field to type in next. */
  focus?: string
  children: ReactNode
}) {
  // What it said while it folds away.
  const last = useRef(done)
  if (done) last.current = done
  const before = useRef(open)
  useEffect(() => {
    const opened = open && !before.current
    before.current = open
    if (!opened || !focus) return
    // Once it is there: a browser would scroll to a field that is still folded.
    const timer = window.setTimeout(() => document.getElementById(focus)?.focus({ preventScroll: true }), 120)
    return () => window.clearTimeout(timer)
  }, [open, focus])
  return (
    <div className="step" data-open={open} data-done={Boolean(done)}>
      <div className="step__line">
        <div>
          <button type="button" onClick={onChange} tabIndex={done ? 0 : -1}>
            <Check size={20} strokeWidth={2.6} />
            <span>
              {last.current?.text}
              <small>{last.current?.hint}</small>
            </span>
            <em>{t('Change')}</em>
          </button>
        </div>
      </div>
      <div className="step__body">
        <div>
          <div className="step__in">{children}</div>
        </div>
      </div>
    </div>
  )
}

function Go({ busy, doing, children }: { busy: boolean; doing?: string; children: ReactNode }) {
  return (
    <button className="pill pill-accent login__go" type="submit" disabled={busy && !doing} aria-busy={busy}>
      {busy && doing ? (
        <>
          <Spinner />
          {doing}
        </>
      ) : (
        children
      )}
    </button>
  )
}

/** The code another Kultr types in to pass its login on. */
function SignInCode({ onLogin, onPassword }: { onLogin: (login: PassedLogin) => Promise<boolean>; onPassword: () => void }) {
  const { code, from, over } = useLoginCode()
  const [host, setHost] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const use = useRef(onLogin)
  use.current = onLogin
  const start = () => {
    setHost(null)
    setFailed(null)
    void showLoginCode(async (login) => {
      setHost(spokenAddress(login.url))
      const ok = await use.current(login)
      if (!ok) setFailed(useAuth.getState().error)
      return ok
    })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    start()
    return hideLoginCode
  }, [])

  const problem = failed ?? (over === 'refused' ? t('The other device said no.') : over === 'old' ? t('The code was only good for ten minutes.') : null)
  return (
    <>
      <h2>{t('Sign in with a code')}</h2>
      {problem ? (
        <>
          <p className="login__problem" role="alert">
            {problem}
          </p>
          <button type="button" className="pill pill-accent login__go" onClick={start}>
            {t('New code')}
          </button>
        </>
      ) : host || from ? (
        <p className="login__waiting" role="status">
          <Spinner />
          {host ? t('Signing in to %@…', host) : t('Now say yes on “%@”.', from ?? '')}
        </p>
      ) : (
        <>
          <Qr text={addressOfLoginCode(code ?? 'AAAAAAAAAA')} label={t('QR code')} />
          <p className="login__code">{showCode(code ?? '')}</p>
          <p className="login__hint">{t('In a Kultr that is signed in, open Konnekt, choose “Enter a code” and scan or type this.')}</p>
        </>
      )}
      <button type="button" className="login__text" onClick={onPassword}>
        {t('Use a password instead')}
      </button>
    </>
  )
}
