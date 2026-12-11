import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react'
import type { Song } from '@/api/types'
import { maybeClient } from '@/api/subsonic'
import { isLocalId } from '@/local/files'
import { useToast } from '@/store/ui'
import {
  afterSave,
  currentConnection,
  fetchOriginal,
  isComplete,
  locateOnServer,
  openFiles,
  saveEdited,
  songExtension,
  type AlbumEdit,
  type FilesSession,
} from '@/edit/center'
import { renderInBackground } from '@/edit/run'
import { changesBetween, coverArt, isEmptyChanges, type TagValues } from '@/edit/tags'
import { Modal } from '../ui'
import { CoverEditor } from './CoverEditor'
import { FieldInput, Progress, SetupSheet } from './SongEditor'
import { t } from '@/i18n'

type Stage =
  | { kind: 'ready' }
  | { kind: 'saving'; text: string; fraction: number }
  | { kind: 'done' }
  | { kind: 'failed'; message: string }

type Outcome = { saved: true } | { saved: false; reason: string }

/**
 * Changes the album's details in every one of its songs at once: album,
 * album artist, year, genre and cover. Only the fields that were changed
 * are written; each song keeps its own title, artist and number.
 */
export function AlbumEditor({ edit, onClose }: { edit: AlbumEdit; onClose: () => void }) {
  const { album, songs } = edit
  const local = songs.length > 0 && isLocalId(songs[0].id)
  const start = useMemo<TagValues>(() => {
    const first = songs[0]
    return {
      fields: {
        album: album.name,
        albumArtist: album.artist ?? first?.artist ?? '',
        year: String(album.year ?? first?.year ?? ''),
        genre: album.genre ?? first?.genre ?? '',
      },
      cover: null,
    }
  }, [album, songs])
  const [initial, setInitial] = useState<TagValues>(start)
  const [edited, setEdited] = useState<TagValues>(start)
  const [coverLoading, setCoverLoading] = useState(false)
  const [stage, setStage] = useState<Stage>({ kind: 'ready' })
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const editedRef = useRef(edited)
  editedRef.current = edited

  const changes = useMemo(() => changesBetween(initial, edited), [initial, edited])
  const busy = stage.kind === 'saving'
  const failures = Object.values(outcomes).filter((outcome) => !outcome.saved).length

  const recheck = async () => {
    if (local || isComplete(await currentConnection())) setProblem(null)
    else setProblem(t("Set up how Kultr reaches your server's music files to save there."))
  }

  // The cover as the server shows it, so the form starts with what is there.
  useEffect(() => {
    void recheck()
    const url = maybeClient()?.coverArtUrl(album.coverArt ?? songs[0]?.coverArt)
    if (!url) return
    let live = true
    setCoverLoading(true)
    void (async () => {
      try {
        const response = await fetch(url, { credentials: 'omit' })
        const type = response.headers.get('content-type') ?? ''
        if (!response.ok || !type.startsWith('image/')) return
        const art = coverArt(new Uint8Array(await response.arrayBuffer()))
        if (!live) return
        setInitial((old) => ({ ...old, cover: art }))
        if (editedRef.current.cover === null) setEdited((old) => ({ ...old, cover: art }))
      } catch {
        /* no cover to show */
      } finally {
        if (live) setCoverLoading(false)
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album.id])

  /** Writes the changes into every song, one after another, then rescans once. */
  const save = async () => {
    if (isEmptyChanges(changes) || busy) return
    let files: FilesSession | null = null
    if (!local) {
      if (!isComplete(await currentConnection())) {
        setSetupOpen(true)
        return
      }
      setStage({ kind: 'saving', text: t("Connecting to your server's files…"), fraction: 0 })
      try {
        files = await openFiles()
      } catch (err) {
        setStage({ kind: 'failed', message: (err as Error).message })
        return
      }
    }
    // Trying again only redoes the songs that didn't make it.
    const todo = songs.filter((song) => !outcomes[song.id]?.saved)
    const next: Record<string, Outcome> = Object.fromEntries(
      Object.entries(outcomes).filter(([, outcome]) => outcome.saved),
    )
    const saved: Song[] = []
    for (const [index, song] of todo.entries()) {
      const base = index / todo.length
      const text = t('Song %@ of %@: %@', index + 1, todo.length, song.title)
      setStage({ kind: 'saving', text, fraction: base })
      try {
        const path = files ? await locateOnServer(song, files) : null
        const original = await fetchOriginal(song, (fraction) =>
          setStage({ kind: 'saving', text, fraction: base + ((fraction ?? 0) * 0.7) / todo.length }),
        )
        const { output } = await renderInBackground(original, songExtension(song), null, changes)
        await saveEdited(song, original, output, files && path ? { session: files, path } : null, () => undefined)
        saved.push(song)
        next[song.id] = { saved: true }
      } catch (err) {
        next[song.id] = { saved: false, reason: (err as Error).message }
      }
      setOutcomes({ ...next })
    }
    await files?.close()
    if (saved.length) afterSave(saved, { local, soundChanged: false })
    const failed = Object.values(next).filter((outcome) => !outcome.saved).length
    if (failed === 0) {
      const total = Object.keys(next).length
      useToast
        .getState()
        .show(local ? t('Saved %@ songs.', total) : t('Saved %@ songs. Navidrome is picking up the changes.', total), 'success')
      onClose()
      return
    }
    setStage({ kind: 'done' })
  }

  const cancel = () => {
    if (busy) return
    if (stage.kind !== 'done' && !isEmptyChanges(changes)) setConfirmDiscard(true)
    else onClose()
  }

  const total = album.songCount ?? songs.length
  const skipped = total > songs.length ? total - songs.length : 0

  return createPortal(
    <div className="scrim editor-scrim" role="dialog" aria-modal="true" aria-label={t('Edit “%@”', album.name)}>
      <div
        className="sheet glass glass-strong editor editor--album"
        tabIndex={-1}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape' && !setupOpen && !confirmDiscard) cancel()
        }}
      >
        <div className="sheet__head">
          <h2 className="editor__title">{album.name}</h2>
          <button className="pill" disabled={busy} onClick={cancel}>
            {stage.kind === 'done' ? t('Close') : t('Cancel')}
          </button>
          <button className="pill pill-accent" disabled={busy || isEmptyChanges(changes)} onClick={() => void save()}>
            {stage.kind === 'done' ? t('Try again') : t('Save')}
          </button>
        </div>

        {problem ? (
          <button className="editor__problem" onClick={() => setSetupOpen(true)}>
            <TriangleAlert size={16} color="var(--warning)" />
            <span>{problem}</span>
            <span className="editor__problem-action">
              {t('Set up')}
              <ChevronRight size={14} />
            </span>
          </button>
        ) : null}

        <fieldset className="editor__details" disabled={busy}>
          <CoverEditor
            cover={edited.cover}
            onChange={(cover) => setEdited({ ...edited, cover })}
            placeholder={coverLoading ? t('Loading the cover…') : t('No cover')}
          />
          <p className="row__hint">{t("A new cover goes into every song's file. A cover.jpg in the album's folder isn't changed.")}</p>
          <div className="editor__fields">
            <FieldInput field="album" values={edited} onChange={setEdited} />
            <FieldInput field="albumArtist" values={edited} onChange={setEdited} />
            <div className="editor__fields-row">
              <FieldInput field="year" values={edited} onChange={setEdited} />
            </div>
            <FieldInput field="genre" values={edited} onChange={setEdited} />
          </div>
          <p className="row__hint">
            {t('Only the fields you change are written, into all %@ songs.', songs.length)}
            {skipped ? ` ${t("%@ of its songs are in a format Kultr can't write (Ogg or Opus) and stay as they are.", skipped)}` : ''}
          </p>

          <h4 className="editing-setup__title">{t('Songs')}</h4>
          <div className="editor__songs">
            {songs.map((song) => {
              const outcome = outcomes[song.id]
              return (
                <div className="editor__song" key={song.id}>
                  <span className="editor__mono editor__dim">{song.track ?? '–'}</span>
                  <span className="editor__song-title">{song.title}</span>
                  {outcome?.saved ? (
                    <CircleCheck size={16} color="var(--accent)" aria-label={t('Saved')} />
                  ) : outcome ? (
                    <span className="editor__song-failed" title={outcome.reason}>
                      <TriangleAlert size={16} color="var(--warning)" />
                      <span>{outcome.reason}</span>
                    </span>
                  ) : null}
                </div>
              )
            })}
          </div>
        </fieldset>

        {stage.kind === 'saving' ? (
          <div className="editor__footer">
            <Progress text={stage.text} fraction={stage.fraction} />
          </div>
        ) : stage.kind === 'failed' ? (
          <div className="editor__footer editor__footer--row">
            <span>{stage.message}</span>
            <button className="pill" onClick={() => setStage({ kind: 'ready' })}>
              {t('OK')}
            </button>
          </div>
        ) : stage.kind === 'done' ? (
          <div className="editor__footer">
            <p className="row__hint">
              {t("%@ of %@ songs couldn't be saved; the others are done. The reason is next to each one.", failures, songs.length)}
            </p>
          </div>
        ) : null}
      </div>

      <Modal
        open={confirmDiscard}
        onClose={() => setConfirmDiscard(false)}
        title={t('Discard your changes?')}
        footer={
          <>
            <button className="pill" onClick={() => setConfirmDiscard(false)}>
              {t('Keep editing')}
            </button>
            <button className="pill" style={{ color: 'var(--danger)' }} onClick={onClose}>
              {t('Discard changes')}
            </button>
          </>
        }
      >
        <p className="row__hint">{t('Nothing has been saved to the files yet.')}</p>
      </Modal>

      <SetupSheet
        open={setupOpen}
        onClose={() => {
          setSetupOpen(false)
          void recheck()
        }}
      />
    </div>,
    document.body,
  )
}
