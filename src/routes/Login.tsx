import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, HardDrive, Info, Server, ShieldCheck, Tag, User } from 'lucide-react'
import { Logo } from '@/components/Logo'
import { useAuth } from '@/store/auth'
import { hostLabel } from '@/store/auth'
import { Spinner, Switch } from '@/components/ui'
import { CodeCard } from '@/components/Devices'
import { LocalMusicChooser } from '@/components/LocalMusic'
import { isLocalProfile, profileName } from '@/store/auth'
import { desktop } from '@/local/folders'
import { t } from '@/i18n'

/**
 * Connection screen.
 *
 * The server field accepts anything sensible — "music.example.com",
 * "http://192.168.1.10:4533", or blank when Kultr is served from the same
 * origin as Navidrome behind a reverse proxy.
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

  const [serverUrl, setServerUrl] = useState(presetServer)
  const [label, setLabel] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [showPassword, setShowPassword] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [plainAuth, setPlainAuth] = useState(false)

  useEffect(() => {
    if (!adding && auth.status === 'connected') navigate('/', { replace: true })
  }, [adding, auth.status, navigate])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const ok = await auth.login({
      serverUrl: lockedServer ? presetServer : serverUrl,
      username,
      password,
      authMode: plainAuth ? 'plain' : 'token',
      label,
      remember,
    })
    if (ok) navigate('/', { replace: true })
  }

  const busy = auth.status === 'connecting'
  // The desktop app is never on the same address as Navidrome.
  const inDesktop = Boolean(desktop())

  return (
    <div className="login">
      <form className="login__card glass glass-strong" onSubmit={submit}>
        <div className="login__brand">
          <Logo size={78} />
          <div>
            <h1 style={{ textAlign: 'center', fontSize: 26 }}>{t("Kultr")}</h1>
            <p className="login__tagline">
              {adding
                ? t("Add another Navidrome server, or the music on this computer.")
                : t("A modern, minimalist player for your Navidrome server, or for the music on this computer.")}
              <br />
              {t("Crossfade, InjeKt, Karousel, and your whole library at hand.")}</p>
          </div>
        </div>

        {auth.profiles.length > 0 ? (
          <div className="login__profiles">
            <span className="login__hint">{t("Saved libraries")}</span>
            {auth.profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className="login__profile"
                onClick={async () => {
                  const ok = await auth.switchProfile(profile.id)
                  if (ok) navigate('/', { replace: true })
                  else {
                    setServerUrl(profile.serverUrl)
                    setUsername(profile.username)
                  }
                }}
              >
                {isLocalProfile(profile) ? <HardDrive size={16} /> : <Server size={16} />}
                <span style={{ flex: 1, minWidth: 0 }}>
                  {profileName(profile)}
                  <small>{isLocalProfile(profile) ? t("Music on this computer") : profile.username}</small>
                </span>
              </button>
            ))}
            <div className="hairline" style={{ margin: '8px 0' }} />
          </div>
        ) : null}

        {!lockedServer ? (
          <div className="login__field">
            <label htmlFor="server">{t("Server address")}</label>
            <div className="field">
              <Server size={16} opacity={0.6} />
              <input
                id="server"
                name="url"
                value={serverUrl}
                placeholder={t("https://music.example.com")}
                autoComplete="url"
                spellCheck={false}
                required={inDesktop}
                onChange={(event) => setServerUrl(event.target.value)}
              />
            </div>
            <span className="login__hint">
              {inDesktop
                ? t("Your Navidrome’s address, e.g. http://192.168.1.10:4533 or https://music.example.com.")
                : t("Leave this empty if Kultr is served from the same address as Navidrome.")}
            </span>
          </div>
        ) : null}

        <div className="login__field">
          <label htmlFor="label">{t("Name")}{' '}<span className="login__optional">{t("optional")}</span></label>
          <div className="field">
            <Tag size={16} opacity={0.6} />
            <input
              id="label"
              name="label"
              value={label}
              placeholder={serverUrl ? hostLabel(serverUrl) : t("Living room, Home NAS, …")}
              spellCheck={false}
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <span className="login__hint">
            {t("What to call this server in Kultr. Leave it empty to use its address.")}</span>
        </div>

        <div className="login__field">
          <label htmlFor="username">{t("Username")}</label>
          <div className="field">
            <User size={16} opacity={0.6} />
            <input
              id="username"
              name="username"
              value={username}
              autoComplete="username"
              spellCheck={false}
              required
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
        </div>

        <div className="login__field">
          <label htmlFor="password">{t("Password")}</label>
          <div className="field">
            <ShieldCheck size={16} opacity={0.6} />
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              autoComplete="current-password"
              required
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="iconbtn"
              style={{ width: 28, height: 28 }}
              aria-label={showPassword ? t("Hide password") : t("Show password")}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>

        <div className="row" style={{ borderTop: 0, padding: 0 }}>
          <div className="row__text">
            <span className="row__label">{t("Stay signed in")}</span>
            <span className="row__hint">
              {t("Subsonic authentication needs your password on every request, so it is stored in this browser. Turn this off to keep it only until you close the tab.")}</span>
          </div>
          <Switch checked={remember} onChange={setRemember} label={t("Stay signed in")} />
        </div>

        {auth.error ? <div className="login__error">{auth.error}</div> : null}

        <button className="pill pill-accent pill-lg" type="submit" disabled={busy} style={{ justifyContent: 'center' }}>
          {busy ? <Spinner /> : null}
          {busy ? t("Connecting…") : t("Connect")}
        </button>

        <button
          type="button"
          className="login__hint"
          style={{ textAlign: 'left', textDecoration: 'underline' }}
          onClick={() => setAdvanced((value) => !value)}
        >
          {advanced ? t("Hide advanced options") : t("Advanced options")}
        </button>

        {advanced ? (
          <div className="row" style={{ borderTop: 0, paddingTop: 0 }}>
            <div className="row__text">
              <span className="row__label">{t("Send the password in plain form")}</span>
              <span className="row__hint">
                {t("Only needed if your server has token authentication disabled. Use HTTPS if you turn this on.")}</span>
            </div>
            <Switch checked={plainAuth} onChange={setPlainAuth} label={t("Plain password")} />
          </div>
        ) : null}

        <p className="login__hint" style={{ display: 'flex', gap: 8 }}>
          <Info size={14} style={{ flex: 'none', marginTop: 2 }} />
          <span>
            {t("Getting a connection error? Your browser blocks cross-origin requests unless Navidrome allows them. The install guide shows a one-file reverse proxy that puts Kultr and Navidrome on the same address and removes the problem entirely.")}{serverUrl ? (
              <>
                {' '}
                {t("Connecting to")}{' '}<strong>{hostLabel(serverUrl)}</strong>.
              </>
            ) : null}
          </span>
        </p>
      </form>

      {lockedServer ? null : (
        <section className="login__card login__local glass glass-strong" aria-labelledby="local-heading">
          <div className="login__local-head">
            <HardDrive size={18} />
            <h2 id="local-heading">{t("No server? Play the music on this computer")}</h2>
          </div>
          <p className="login__hint">
            {t("Kultr works without Navidrome too. Point it at the folder your music is in and it builds the library from the files: albums, artists, covers, lyrics, favourites, playlists and play counts, all kept on this computer.")}</p>
          <LocalMusicChooser onReady={() => navigate('/', { replace: true })} />
        </section>
      )}
      <CodeCard />
    </div>
  )
}
