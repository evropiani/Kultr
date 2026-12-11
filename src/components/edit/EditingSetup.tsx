import { useEffect, useState } from 'react'
import { KeyRound, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react'
import type { Song } from '@/api/types'
import { maybeClient } from '@/api/subsonic'
import { formatBytes } from '@/lib/format'
import { isLocalProfile, useAuth } from '@/store/auth'
import { useToast } from '@/store/ui'
import {
  KEEP_DAYS,
  currentConnection,
  editingBridge,
  isComplete,
  listBackups,
  removeBackup,
  restoreBackup,
  suggestedConnection,
  testConnection,
  useEditing,
  type EditBackup,
  type FileConnection,
} from '@/edit/center'
import { Menu, Modal, Segmented, Spinner, useMenu } from '../ui'
import { locale, t } from '@/i18n'

/**
 * Settings → Song editing: how Kultr reaches the server's music files to
 * save edited songs (Navidrome can't write them itself), and the originals
 * kept on this computer for a week.
 */
export function EditingSetup({ showOriginals = true }: { showOriginals?: boolean }) {
  const profile = useAuth((state) => state.profiles.find((entry) => entry.id === state.activeId) ?? null)
  const local = isLocalProfile(profile)
  return (
    <>
      {!local && profile ? <ConnectionForm key={profile.id} profileId={profile.id} /> : null}
      {showOriginals ? <Originals /> : null}
    </>
  )
}

const sameSettings = (a: FileConnection, b: FileConnection | null) =>
  Boolean(b) &&
  a.kind === b!.kind &&
  a.host.trim() === b!.host &&
  (a.kind === 'webdav' || Number(a.port) === b!.port) &&
  a.username.trim() === b!.username &&
  a.musicFolder.trim() === b!.musicFolder

function ConnectionForm({ profileId }: { profileId: string }) {
  const version = useEditing((state) => state.version)
  const [saved, setSaved] = useState<FileConnection | null>(null)
  const [draft, setDraft] = useState<FileConnection | null>(null)
  const [password, setPassword] = useState('')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  useEffect(() => {
    let live = true
    void currentConnection().then((connection) => {
      if (!live) return
      setSaved(connection)
      setDraft((old) => old ?? connection ?? suggestedConnection())
    })
    return () => {
      live = false
    }
  }, [version, profileId])

  const bridge = editingBridge()
  if (!draft || !bridge) return null
  const set = (patch: Partial<FileConnection>) => setDraft({ ...draft, ...patch })

  const test = async () => {
    setTesting(true)
    setResult(null)
    let sample: Song | null = null
    try {
      sample = (await maybeClient()?.getRandomSongs({ size: 1 }))?.[0] ?? null
    } catch {
      sample = null
    }
    setResult(await testConnection(sample))
    setTesting(false)
  }

  const save = async () => {
    try {
      const next = await bridge.saveConnection(profileId, { ...draft, port: Number(draft.port) || 22 }, password || null)
      setPassword('')
      setSaved(next)
      setDraft(next)
      useEditing.getState().bump()
      await test()
    } catch (err) {
      setResult((err as Error).message)
    }
  }

  const canSave =
    isComplete(draft) && (password !== '' || (Boolean(saved?.hasPassword) && !sameSettings(draft, saved)))

  return (
    <div className="editing-setup">
      <h4 className="editing-setup__title">{t("Your server's music files")}</h4>
      <p className="row__hint">
        {t("Navidrome doesn't change music files itself, so Kultr saves edited songs straight into the music folder with this login (your seedbox's SFTP or WebDAV login, for example) and then asks Navidrome to scan.")}
      </p>

      <div className="editing-form">
        <label>{t('Connect with')}</label>
        <Segmented
          value={draft.kind}
          options={[
            { value: 'sftp', label: 'SFTP' },
            { value: 'webdav', label: 'WebDAV' },
          ]}
          onChange={(kind) => set({ kind })}
        />
        {draft.kind === 'sftp' ? (
          <>
            <label htmlFor="edit-host">{t('Server')}</label>
            <div className="editing-form__pair">
              <input
                id="edit-host"
                className="field-input"
                value={draft.host}
                placeholder="name.example.com"
                spellCheck={false}
                onChange={(event) => set({ host: event.target.value })}
              />
              <input
                className="field-input editing-form__port"
                aria-label={t('Port')}
                inputMode="numeric"
                value={String(draft.port)}
                placeholder="22"
                onChange={(event) => set({ port: Number(event.target.value.replace(/\D/g, '')) || 0 })}
              />
            </div>
          </>
        ) : (
          <>
            <label htmlFor="edit-host">{t('Address')}</label>
            <input
              id="edit-host"
              className="field-input"
              value={draft.host}
              placeholder="https://example.com/files/"
              spellCheck={false}
              onChange={(event) => set({ host: event.target.value })}
            />
          </>
        )}
        <label htmlFor="edit-user">{t('User')}</label>
        <input
          id="edit-user"
          className="field-input"
          value={draft.username}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('Login name')}
          onChange={(event) => set({ username: event.target.value })}
        />
        <label htmlFor="edit-password">{t('Password')}</label>
        <input
          id="edit-password"
          className="field-input"
          type="password"
          autoComplete="new-password"
          value={password}
          placeholder={saved?.hasPassword ? t('Saved') : t('Password')}
          onChange={(event) => setPassword(event.target.value)}
        />
        <label htmlFor="edit-folder">{t('Music folder')}</label>
        <input
          id="edit-folder"
          className="field-input"
          value={draft.musicFolder}
          spellCheck={false}
          placeholder={t('Kultr finds it')}
          onChange={(event) => set({ musicFolder: event.target.value })}
        />
      </div>

      <div className="editing-setup__actions">
        <button className="pill pill-accent" disabled={!canSave || testing} onClick={() => void save()}>
          {saved ? t('Save changes and test') : t('Save and test')}
        </button>
        <button className="pill" disabled={!isComplete(saved) || testing} onClick={() => void test()}>
          {testing ? <Spinner /> : null}
          {t('Test')}
        </button>
        {saved?.hostKey ? (
          <button className="pill" onClick={() => void bridge.forgetHostKey(profileId).then(() => useEditing.getState().bump())}>
            <KeyRound size={14} />
            {t("Forget the server's key")}
          </button>
        ) : null}
        {saved ? (
          <button className="pill" style={{ color: 'var(--danger)' }} onClick={() => setConfirmRemove(true)}>
            {t('Remove the connection')}
          </button>
        ) : null}
      </div>
      {result ? <p className="editing-setup__result">{result}</p> : null}
      <p className="row__hint">
        {t('The test signs in and looks for one of your songs in the music folder.')}
        {saved?.hostKey
          ? ` ${t("Kultr trusts the SFTP server's key from the first connection and stops if it ever changes. Forget it only when you know the server got a new key.")}`
          : ''}
        {saved?.savedOnly ? ` ${t("This system can't keep the password encrypted, so Kultr asks for it again after it restarts.")}` : ''}
        {` ${t('The login stays on this computer and is never part of a settings export.')}`}
      </p>

      <Modal
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t('Remove the connection?')}
        footer={
          <>
            <button className="pill" onClick={() => setConfirmRemove(false)}>
              {t('Cancel')}
            </button>
            <button
              className="pill"
              style={{ color: 'var(--danger)' }}
              onClick={async () => {
                await bridge.forgetConnection(profileId)
                setConfirmRemove(false)
                setSaved(null)
                setDraft(suggestedConnection())
                setPassword('')
                setResult(null)
                useEditing.getState().bump()
              }}
            >
              {t('Remove')}
            </button>
          </>
        }
      >
        <p className="row__hint">{t("Kultr forgets the login and can't save edited songs to the server until it is set up again.")}</p>
      </Modal>
    </div>
  )
}

/** The originals kept before songs were saved over. */
function Originals() {
  const version = useEditing((state) => state.version)
  const [items, setItems] = useState<EditBackup[]>([])
  const [restoring, setRestoring] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [target, setTarget] = useState<EditBackup | null>(null)
  const menu = useMenu()
  const [menuFor, setMenuFor] = useState<EditBackup | null>(null)

  useEffect(() => {
    let live = true
    void listBackups().then((list) => live && setItems(list))
    return () => {
      live = false
    }
  }, [version])

  const restore = async (backup: EditBackup) => {
    setTarget(null)
    setRestoring(backup.id)
    setProblem(null)
    try {
      await restoreBackup(backup)
      useToast.getState().show(t('Put back “%@”.', backup.title), 'success')
    } catch (err) {
      setProblem((err as Error).message)
    }
    setRestoring(null)
  }

  const until = (backup: EditBackup) =>
    new Date(backup.expires).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <div className="editing-setup">
      <h4 className="editing-setup__title">{t('Originals on this computer')}</h4>
      {items.length === 0 ? <p className="row__hint">{t('None right now.')}</p> : null}
      {items.map((backup) => (
        <div className="editing-original" key={backup.id}>
          <div className="editing-original__text">
            <span className="row__label">{backup.title}</span>
            <span className="row__hint">
              {[backup.artist, formatBytes(backup.size), t('kept until %@', until(backup))].filter(Boolean).join(' · ')}
            </span>
          </div>
          {restoring === backup.id ? (
            <Spinner />
          ) : (
            <button
              className="iconbtn"
              aria-label={t('Options for %@', backup.title)}
              onClick={(event) => {
                setMenuFor(backup)
                menu.open(event)
              }}
            >
              <MoreHorizontal size={18} />
            </button>
          )}
        </div>
      ))}
      {problem ? <p className="editing-setup__result" data-tone="danger">{problem}</p> : null}
      <p className="row__hint">
        {t('Before a song is saved over, Kultr keeps its original here for %@ days and then deletes it. Put one back if an edit went wrong.', KEEP_DAYS)}
      </p>
      <Menu
        anchor={menu.anchor}
        onClose={menu.close}
        items={
          menuFor
            ? [
                { label: t('Put the original back'), icon: <RotateCcw size={15} />, onSelect: () => setTarget(menuFor) },
                {
                  label: t('Delete it now'),
                  icon: <Trash2 size={15} />,
                  danger: true,
                  onSelect: () => void removeBackup(menuFor).catch((err) => setProblem((err as Error).message)),
                },
              ]
            : []
        }
      />
      <Modal
        open={target !== null}
        onClose={() => setTarget(null)}
        title={t('Put the original back?')}
        footer={
          <>
            <button className="pill" onClick={() => setTarget(null)}>
              {t('Cancel')}
            </button>
            <button className="pill pill-accent" onClick={() => target && void restore(target)}>
              {t('Put it back')}
            </button>
          </>
        }
      >
        <p className="row__hint">
          {t('“%@” goes back to how it was before the edit; the edited version is replaced.', target?.title ?? '')}
        </p>
      </Modal>
    </div>
  )
}
