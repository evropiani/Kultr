import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ChevronRight,
  Ear,
  Pause,
  Play,
  Scissors,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import type { Song } from '@/api/types'
import { isLocalId } from '@/local/files'
import { usePlayer } from '@/store/player'
import { useToast } from '@/store/ui'
import type { Bytes } from '@/edit/bytes'
import {
  afterSave,
  currentConnection,
  fetchOriginal,
  isComplete,
  locateOnServer,
  openFiles,
  saveEdited,
  songExtension,
  type FilesSession,
} from '@/edit/center'
import { cutPrecision, type Opened } from '@/edit/fileEditor'
import {
  addCut,
  changesAudio,
  isRemoved,
  isValid,
  kept,
  MINIMUM_CUT_MS,
  moveCut,
  newPlan,
  playable,
  removeCut,
  resetPlan,
  resultMs,
  resultPosition,
  setEnd,
  setStart,
  type EditPlan,
} from '@/edit/plan'
import { openInBackground, renderInBackground } from '@/edit/run'
import { changesBetween, isEmptyChanges, valueOf, type TagField, type TagValues } from '@/edit/tags'
import { Modal, Segmented, Spinner } from '../ui'
import { CoverEditor } from './CoverEditor'
import { EditingSetup } from './EditingSetup'
import { t } from '@/i18n'

/** "1:02.3": minutes, seconds and tenths, for the editor's times. */
export function editClock(ms: number): string {
  const tenths = Math.floor(Math.max(0, ms) / 100)
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`
}

type Stage =
  | { kind: 'loading'; text: string; fraction: number | null }
  | { kind: 'ready' }
  | { kind: 'saving'; text: string; fraction: number | null }
  | { kind: 'failed'; message: string }

/** What the fine controls move: the start, the end, or one edge of a cut. */
export type Handle = 'start' | 'end' | `from:${string}` | `to:${string}`

const cutIdOf = (handle: Handle): string | null =>
  handle.startsWith('from:') ? handle.slice(5) : handle.startsWith('to:') ? handle.slice(3) : null

export function positionOf(plan: EditPlan, handle: Handle): number {
  if (handle === 'start') return plan.start
  if (handle === 'end') return plan.end
  const cut = plan.cuts.find((entry) => entry.id === cutIdOf(handle))
  if (!cut) return 0
  return handle.startsWith('from:') ? cut.from : cut.to
}

export function moveHandle(plan: EditPlan, handle: Handle, ms: number): EditPlan {
  if (handle === 'start') return setStart(plan, ms)
  if (handle === 'end') return setEnd(plan, ms)
  const id = cutIdOf(handle)!
  return handle.startsWith('from:') ? moveCut(plan, id, { from: ms }) : moveCut(plan, id, { to: ms })
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/mp4',
  alac: 'audio/mp4',
  wav: 'audio/wav',
  wave: 'audio/wav',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  aifc: 'audio/aiff',
}

const PEAKS = 2400

/** The loudest moment in each of `count` slices of the song, from 0 to 1; null when the system can't decode it. */
async function peaksOf(bytes: Bytes, durationMs: number, count = PEAKS): Promise<Float32Array | null> {
  try {
    const context = new OfflineAudioContext(1, 1, 44100)
    // decodeAudioData takes the buffer away, so it gets a copy.
    const buffer = await context.decodeAudioData(bytes.slice().buffer)
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))
    const rate = buffer.sampleRate
    const peaks = new Float32Array(count)
    let loudest = 0
    for (let i = 0; i < count; i++) {
      const from = Math.floor(((i / count) * durationMs * rate) / 1000)
      const to = Math.min(buffer.length, Math.floor((((i + 1) / count) * durationMs * rate) / 1000))
      let peak = 0
      for (const data of channels) {
        for (let s = from; s < to; s += 2) {
          const value = Math.abs(data[s])
          if (value > peak) peak = value
        }
      }
      peaks[i] = peak
      if (peak > loudest) loudest = peak
    }
    if (loudest > 0) for (let i = 0; i < count; i++) peaks[i] /= loudest
    return peaks
  } catch {
    return null
  }
}

/**
 * Editing one song: trim its start and end, cut sections out, change its
 * details and cover, then save it over the original (which stays on this
 * computer for a week).
 */
export function SongEditor({ song, onClose }: { song: Song; onClose: () => void }) {
  const local = isLocalId(song.id)
  const extension = songExtension(song)
  const [stage, setStage] = useState<Stage>({ kind: 'loading', text: t('Getting the file…'), fraction: null })
  const [tab, setTab] = useState<'sound' | 'details'>('sound')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [plan, setPlanState] = useState<EditPlan>(newPlan(0))
  const [peaks, setPeaks] = useState<Float32Array | null>(null)
  const [values, setValues] = useState<TagValues>({ fields: {}, cover: null })
  const [edited, setEdited] = useState<TagValues>({ fields: {}, cover: null })
  const [selected, setSelected] = useState<Handle>('start')
  const [zoom, setZoom] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState(0)
  const [cannotPlay, setCannotPlay] = useState(false)
  const [remotePath, setRemotePath] = useState<string | null>(null)
  const [locateProblem, setLocateProblem] = useState<string | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const original = useRef<Bytes | null>(null)
  const files = useRef<FilesSession | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const audioUrl = useRef<string | null>(null)
  const planRef = useRef(plan)
  const stopAt = useRef<number | null>(null)
  const frame = useRef<number | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const closed = useRef(false)

  const setPlan = useCallback((next: EditPlan) => {
    planRef.current = next
    setPlanState(next)
  }, [])

  const changes = useMemo(() => changesBetween(values, edited), [values, edited])
  const hasChanges = changesAudio(plan) || !isEmptyChanges(changes)
  const busy = stage.kind === 'saving'
  const canCut = opened?.canCut ?? false

  // ------------------------------------------------------------- loading --

  /** Connects to the server's files and finds the song there, so a problem shows before any editing. */
  const findOnServer = useCallback(async (): Promise<string | null> => {
    if (local) return null
    if (!isComplete(await currentConnection())) {
      setLocateProblem(t("Set up how Kultr reaches your server's music files to save there."))
      return null
    }
    try {
      files.current ??= await openFiles()
      const path = await locateOnServer(song, files.current)
      setRemotePath(path)
      setLocateProblem(null)
      return path
    } catch (err) {
      await files.current?.close()
      files.current = null
      setRemotePath(null)
      setLocateProblem((err as Error).message)
      return null
    }
  }, [local, song])

  useEffect(() => {
    closed.current = false
    void (async () => {
      try {
        const bytes = await fetchOriginal(song, (fraction) => {
          if (!closed.current) setStage({ kind: 'loading', text: t('Getting the file…'), fraction })
        })
        if (closed.current) return
        original.current = bytes
        setStage({ kind: 'loading', text: t('Reading it…'), fraction: null })
        const file = await openInBackground(bytes, extension)
        const wave = file.canCut ? await peaksOf(bytes, file.durationMs) : null
        if (closed.current) return
        setOpened(file)
        setPeaks(wave)
        setPlan(newPlan(file.durationMs))
        setValues(file.values)
        setEdited({ fields: { ...file.values.fields }, cover: file.values.cover })
        if (!file.canCut) setTab('details')
        if (file.canCut) {
          audioUrl.current = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[extension] ?? 'audio/mpeg' }))
          const element = new Audio(audioUrl.current)
          element.preload = 'auto'
          element.addEventListener('error', () => setCannotPlay(true))
          audio.current = element
        }
        setStage({ kind: 'ready' })
        sheet.current?.focus()
        await findOnServer()
      } catch (err) {
        if (!closed.current) setStage({ kind: 'failed', message: (err as Error).message })
      }
    })()
    return () => {
      closed.current = true
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      audio.current?.pause()
      audio.current = null
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current)
      audioUrl.current = null
      void files.current?.close()
      files.current = null
      original.current = null
    }
    // Loads once per song.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id])

  // ------------------------------------------------------------- preview --

  const stopPreview = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    audio.current?.pause()
    stopAt.current = null
    setPlaying(false)
  }, [])

  const tick = useCallback(() => {
    const element = audio.current
    if (!element) return
    const now = element.currentTime * 1000
    if ((stopAt.current !== null && now >= stopAt.current) || element.ended) return stopPreview()
    const current = planRef.current
    if (isRemoved(current, now)) {
      const next = playable(current, now)
      if (next === null) return stopPreview()
      element.currentTime = next / 1000
      setPlayhead(next)
    } else {
      setPlayhead(now)
    }
    frame.current = requestAnimationFrame(tick)
  }, [stopPreview])

  const startPreview = useCallback(
    (from: number, until: number | null = null) => {
      const element = audio.current
      const start = playable(planRef.current, from)
      if (!element || start === null) return
      const player = usePlayer.getState()
      if (player.playback === 'playing') void player.toggle()
      element.currentTime = start / 1000
      setPlayhead(start)
      stopAt.current = until
      void element.play().then(
        () => {
          setPlaying(true)
          if (frame.current !== null) cancelAnimationFrame(frame.current)
          frame.current = requestAnimationFrame(tick)
        },
        () => setCannotPlay(true),
      )
    },
    [tick],
  )

  const togglePreview = () => (playing ? stopPreview() : startPreview(playhead))

  /** About three seconds either side of the selected handle, as the edit will sound. */
  const previewAround = () => {
    const at = positionOf(plan, selected)
    startPreview(Math.max(0, at - 3_000), Math.min(plan.durationMs, at + 3_000))
  }

  const seek = (ms: number) => {
    const at = Math.min(Math.max(0, ms), plan.durationMs)
    setPlayhead(at)
    if (playing) startPreview(at)
  }

  // ------------------------------------------------------------- editing --

  const move = (handle: Handle, ms: number) => setPlan(moveHandle(planRef.current, handle, ms))
  const nudge = (ms: number) => move(selected, positionOf(planRef.current, selected) + ms)

  const cut = () => {
    const length = Math.max(MINIMUM_CUT_MS, Math.min(5_000, Math.round(plan.durationMs / 10)))
    const [next, id] = addCut(plan, playhead, length)
    setPlan(next)
    setSelected(`from:${id}`)
  }

  const dropCut = (id: string) => {
    setPlan(removeCut(plan, id))
    if (cutIdOf(selected) === id) setSelected('start')
  }

  // -------------------------------------------------------------- saving --

  const save = async () => {
    const bytes = original.current
    if (!bytes || !opened || busy) return
    stopPreview()
    const audioChanged = changesAudio(plan)
    if (audioChanged && !isValid(plan)) {
      setStage({ kind: 'failed', message: t('At least a second of the song has to stay.') })
      return
    }
    let path: string | null = null
    if (!local) {
      if (!isComplete(await currentConnection())) {
        setSetupOpen(true)
        return
      }
      path = files.current ? remotePath : null
      if (!path) {
        setStage({ kind: 'saving', text: t('Finding the file on the server…'), fraction: null })
        path = await findOnServer()
        if (!path) {
          setStage({ kind: 'ready' })
          return
        }
      }
    }
    const spans = audioChanged ? kept(plan) : null
    try {
      setStage({ kind: 'saving', text: spans ? t('Cutting at full quality…') : t('Writing the details…'), fraction: null })
      const { output, durationMs } = await renderInBackground(bytes, extension, spans, changes)
      // A last look before anything leaves this computer: it opens, and it is as long as planned.
      if (spans) {
        const expected = spans.reduce((sum, [from, to]) => sum + (to - from), 0)
        if (Math.abs(durationMs - expected) > Math.max(400, expected / 50)) {
          throw new Error(
            t("The cut came out %@ long instead of %@, so Kultr didn't save it.", editClock(durationMs), editClock(expected)),
          )
        }
      }
      setStage({ kind: 'saving', text: local ? t('Saving…') : t('Uploading to the server…'), fraction: 0 })
      await saveEdited(song, bytes, output, path && files.current ? { session: files.current, path } : null, (fraction) =>
        setStage({ kind: 'saving', text: local ? t('Saving…') : t('Uploading to the server…'), fraction }),
      )
      afterSave([song], { local, soundChanged: Boolean(spans) })
      const title = valueOf(edited, 'title') || song.title
      useToast
        .getState()
        .show(local ? t('Saved “%@”.', title) : t('Saved. Navidrome is picking up the change.'), 'success')
      onClose()
    } catch (err) {
      setStage({ kind: 'failed', message: (err as Error).message })
    }
  }

  const cancel = () => {
    if (busy) return
    if (hasChanges) setConfirmDiscard(true)
    else onClose()
  }

  // ------------------------------------------------------------ keyboard --

  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement
    const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (!setupOpen && !confirmDiscard) cancel()
      return
    }
    // The player's own shortcuts would act on the song playing, not on the edit.
    event.stopPropagation()
    if (typing || stage.kind !== 'ready' || tab !== 'sound' || !canCut) return
    if (event.key === ' ') {
      event.preventDefault()
      togglePreview()
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      nudge((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1_000 : 100))
    }
  }

  // --------------------------------------------------------------- view --

  const title = song.title
  const precision = opened ? cutPrecision(opened.format, opened.codec) : 'sample'
  const precisionNote = {
    frame: t('MP3s are cut at the nearest frame, a few hundredths of a second away.'),
    packet: t('AAC files are cut at the nearest packet, a few hundredths of a second away; the start is exact.'),
    block: t('This file is cut at the nearest block of samples, about a tenth of a second away, without re-encoding.'),
    sample: t('This file is cut to the sample.'),
  }[precision]

  return createPortal(
    <div className="scrim editor-scrim" role="dialog" aria-modal="true" aria-label={t('Edit “%@”', title)}>
      <div className="sheet glass glass-strong editor" ref={sheet} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="sheet__head">
          <h2 className="editor__title">{title}</h2>
          <button className="pill" disabled={busy} onClick={cancel}>
            {t('Cancel')}
          </button>
          <button
            className="pill pill-accent"
            disabled={stage.kind !== 'ready' || !hasChanges}
            onClick={() => void save()}
          >
            {t('Save')}
          </button>
        </div>

        {stage.kind === 'loading' ? (
          <Progress text={stage.text} fraction={stage.fraction} />
        ) : stage.kind === 'failed' && !opened ? (
          <div className="editor__center">
            <TriangleAlert size={30} color="var(--warning)" />
            <p>{stage.message}</p>
            <button className="pill" onClick={onClose}>
              {t('Close')}
            </button>
          </div>
        ) : (
          <>
            {canCut ? (
              <div className="editor__tabs">
                <Segmented
                  value={tab}
                  options={[
                    { value: 'sound', label: t('Sound') },
                    { value: 'details', label: t('Details') },
                  ]}
                  onChange={setTab}
                />
              </div>
            ) : null}

            {locateProblem ? (
              <button
                className="editor__problem"
                onClick={() => setSetupOpen(true)}
              >
                <TriangleAlert size={16} color="var(--warning)" />
                <span>{locateProblem}</span>
                <span className="editor__problem-action">
                  {t('Set up')}
                  <ChevronRight size={14} />
                </span>
              </button>
            ) : null}

            {tab === 'sound' && canCut ? (
              <div className="editor__sound">
                <Waveform
                  plan={plan}
                  peaks={peaks}
                  zoom={zoom}
                  playhead={playhead}
                  selected={selected}
                  onSelect={setSelected}
                  onMove={move}
                  onSeek={seek}
                />
                <div className="editor__times">
                  <TimeLabel title={t('Starts at')} value={editClock(plan.start)} selected={selected === 'start'} onClick={() => setSelected('start')} />
                  <TimeLabel title={t('New length')} value={editClock(resultMs(plan))} />
                  <TimeLabel title={t('Ends at')} value={editClock(plan.end)} selected={selected === 'end'} onClick={() => setSelected('end')} />
                </div>

                <div className="editor__transport">
                  <button
                    className="editor__play"
                    onClick={togglePreview}
                    disabled={cannotPlay}
                    aria-label={playing ? t('Pause') : t('Play the edit')}
                  >
                    {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
                  </button>
                  <div className="editor__clock">
                    <strong>{editClock(playhead)}</strong>
                    <span>{t('in the edit: %@', editClock(resultPosition(plan, playhead)))}</span>
                  </div>
                  <span style={{ flex: 1 }} />
                  <button
                    className="pill"
                    onClick={previewAround}
                    disabled={cannotPlay}
                    title={t('Plays three seconds either side of the selected handle, as the edit will sound')}
                  >
                    <Ear size={14} />
                    {t('Hear it')}
                  </button>
                  <select
                    className="field-input editor__zoom"
                    aria-label={t('Zoom')}
                    value={zoom}
                    onChange={(event) => setZoom(Number(event.target.value))}
                  >
                    {[1, 2, 4, 8, 16].map((value) => (
                      <option key={value} value={value}>
                        {value}×
                      </option>
                    ))}
                  </select>
                </div>
                {cannotPlay ? (
                  <p className="row__hint">{t("Kultr can't play this kind of file here, but cutting it still works.")}</p>
                ) : null}

                <FineControls plan={plan} selected={selected} onSelect={setSelected} onNudge={nudge} />

                <div className="editor__actions">
                  <button className="pill" onClick={() => { move('start', playhead); setSelected('start') }}>
                    <ArrowRightToLine size={14} />
                    {t('Start here')}
                  </button>
                  <button className="pill" onClick={() => { move('end', playhead); setSelected('end') }}>
                    <ArrowLeftToLine size={14} />
                    {t('End here')}
                  </button>
                  <button className="pill" onClick={cut}>
                    <Scissors size={14} />
                    {t('Cut')}
                  </button>
                </div>

                {plan.cuts.length ? (
                  <div className="editor__cuts">
                    <div className="editor__cuts-head">
                      <h4>{t('Cut out')}</h4>
                      <button
                        className="pill"
                        style={{ color: 'var(--danger)' }}
                        onClick={() => {
                          setPlan(resetPlan(plan))
                          setSelected('start')
                        }}
                      >
                        {t('Undo all')}
                      </button>
                    </div>
                    {[...plan.cuts]
                      .sort((a, b) => a.from - b.from)
                      .map((entry, index) => (
                        <div
                          key={entry.id}
                          className="editor__cut"
                          data-selected={cutIdOf(selected) === entry.id}
                          onClick={() => setSelected(`from:${entry.id}`)}
                        >
                          <Scissors size={14} color="var(--danger)" />
                          <span className="editor__mono">
                            {editClock(entry.from)} – {editClock(entry.to)}
                          </span>
                          <span className="editor__mono editor__dim">{((entry.to - entry.from) / 1000).toFixed(1)} s</span>
                          <span style={{ flex: 1 }} />
                          <button
                            className="iconbtn"
                            aria-label={t('Remove cut %@', index + 1)}
                            onClick={(event) => {
                              event.stopPropagation()
                              dropCut(entry.id)
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      ))}
                  </div>
                ) : null}

                <p className="row__hint">
                  {t('Cuts keep the original quality.')} {precisionNote}{' '}
                  {t('Space plays and pauses; the arrow keys move the selected handle (with Shift, by a second).')}
                </p>
              </div>
            ) : (
              <DetailsForm values={edited} onChange={setEdited} />
            )}
          </>
        )}

        {stage.kind === 'saving' ? (
          <div className="editor__overlay">
            <div className="editor__overlay-card glass glass-strong">
              <Progress text={stage.text} fraction={stage.fraction} />
            </div>
          </div>
        ) : stage.kind === 'failed' && opened ? (
          <div className="editor__overlay">
            <div className="editor__overlay-card glass glass-strong">
              <TriangleAlert size={26} color="var(--warning)" />
              <p>{stage.message}</p>
              <button className="pill pill-accent" onClick={() => setStage({ kind: 'ready' })}>
                {t('OK')}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} title={t('Discard your changes?')}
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
        <p className="row__hint">{t('Nothing has been saved to the file yet.')}</p>
      </Modal>

      <SetupSheet
        open={setupOpen}
        onClose={() => {
          setSetupOpen(false)
          void findOnServer()
        }}
      />
    </div>,
    document.body,
  )
}

/** Settings → Song editing, over the editor. */
export function SetupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Song editing')}
      footer={
        <button className="pill pill-accent" onClick={onClose}>
          {t('Done')}
        </button>
      }
    >
      <EditingSetup showOriginals={false} />
    </Modal>
  )
}

export function Progress({ text, fraction }: { text: string; fraction: number | null }) {
  return (
    <div className="editor__center">
      {fraction === null ? (
        <Spinner />
      ) : (
        <div className="editor__bar" role="progressbar" aria-valuenow={Math.round(fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
      )}
      <p>{text}</p>
    </div>
  )
}

function TimeLabel({
  title,
  value,
  selected,
  onClick,
}: {
  title: string
  value: string
  selected?: boolean
  onClick?: () => void
}) {
  const content = (
    <>
      <span className="editor__time-title" data-selected={selected}>
        {title}
      </span>
      <strong className="editor__mono">{value}</strong>
    </>
  )
  return onClick ? (
    <button className="editor__time" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="editor__time">{content}</div>
  )
}

/** Moves the selected handle in small steps, for exact cuts. */
function FineControls({
  plan,
  selected,
  onSelect,
  onNudge,
}: {
  plan: EditPlan
  selected: Handle
  onSelect: (handle: Handle) => void
  onNudge: (ms: number) => void
}) {
  const id = cutIdOf(selected)
  const title =
    selected === 'start' ? t('Starts at') : selected === 'end' ? t('Ends at') : selected.startsWith('from:') ? t('Cut starts') : t('Cut ends')
  return (
    <div className="editor__fine">
      {id ? (
        <Segmented
          value={selected}
          options={[
            { value: `from:${id}` as Handle, label: t('Cut starts') },
            { value: `to:${id}` as Handle, label: t('Cut ends') },
          ]}
          onChange={onSelect}
        />
      ) : null}
      <div className="editor__fine-row">
        <div className="editor__fine-value">
          <span>{title}</span>
          <strong className="editor__mono">{editClock(positionOf(plan, selected))}</strong>
        </div>
        <span style={{ flex: 1 }} />
        {(
          [
            ['−1 s', -1_000],
            ['−0.1', -100],
            ['+0.1', 100],
            ['+1 s', 1_000],
          ] as const
        ).map(([label, ms]) => (
          <button key={label} className="pill editor__mono" onClick={() => onNudge(ms)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The song's waveform with what stays in the accent colour: drag the start
 * and end handles to trim, drag a cut's edges to change it, click to move
 * the playhead. Zoomed in, it scrolls sideways.
 */
function Waveform({
  plan,
  peaks,
  zoom,
  playhead,
  selected,
  onSelect,
  onMove,
  onSeek,
}: {
  plan: EditPlan
  peaks: Float32Array | null
  zoom: number
  playhead: number
  selected: Handle
  onSelect: (handle: Handle) => void
  onMove: (handle: Handle, ms: number) => void
  onSeek: (ms: number) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const duration = Math.max(1, plan.durationMs)
  const x = (ms: number) => (ms / duration) * 100
  const msAt = (clientX: number) => {
    const rect = inner.current!.getBoundingClientRect()
    return Math.round((Math.min(Math.max(0, clientX - rect.left), rect.width) / rect.width) * duration)
  }

  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    setWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])

  // Keep the playhead in view while zoomed in.
  useEffect(() => {
    const element = scroller.current
    if (!element || zoom <= 1) return
    const at = (playhead / duration) * element.scrollWidth
    if (at < element.scrollLeft || at > element.scrollLeft + element.clientWidth) element.scrollLeft = at - element.clientWidth / 3
  }, [playhead, zoom, duration])

  const spans = useMemo(() => kept(plan), [plan])

  useEffect(() => {
    const element = canvas.current
    if (!element || !width) return
    const ratio = window.devicePixelRatio || 1
    const cssWidth = Math.min(width * zoom, 16_000)
    const cssHeight = element.clientHeight || 156
    element.width = Math.round(cssWidth * ratio)
    element.height = Math.round(cssHeight * ratio)
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, cssWidth, cssHeight)
    const style = getComputedStyle(element)
    const accent = style.getPropertyValue('--accent').trim() || '#ff7a3d'
    const dim = style.getPropertyValue('--ink-4').trim() || 'rgba(128,128,128,0.45)'
    const bars = Math.max(1, Math.min(peaks?.length ?? 600, Math.floor(cssWidth / 3)))
    const step = cssWidth / bars
    const barWidth = Math.max(1, step * 0.62)
    const middle = cssHeight / 2
    for (let i = 0; i < bars; i++) {
      let peak = 0.35
      if (peaks) {
        const from = Math.floor((i / bars) * peaks.length)
        const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * peaks.length))
        peak = 0
        for (let p = from; p < to; p++) peak = Math.max(peak, peaks[p])
      }
      const ms = ((i + 0.5) / bars) * duration
      const keep = spans.some(([from, to]) => ms >= from && ms < to)
      const height = Math.max(2, peak * (cssHeight - 16))
      context.fillStyle = keep ? accent : dim
      context.fillRect(i * step, middle - height / 2, barWidth, height)
    }
  }, [peaks, spans, width, zoom, duration])

  const drag = (handle: Handle) => (event: React.PointerEvent) => {
    event.preventDefault()
    event.stopPropagation()
    onSelect(handle)
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture(event.pointerId)
    const onPointerMove = (move: PointerEvent) => onMove(handle, msAt(move.clientX))
    const onUp = () => {
      target.removeEventListener('pointermove', onPointerMove)
      target.removeEventListener('pointerup', onUp)
      target.removeEventListener('pointercancel', onUp)
    }
    target.addEventListener('pointermove', onPointerMove)
    target.addEventListener('pointerup', onUp)
    target.addEventListener('pointercancel', onUp)
  }

  const handle = (kind: Handle, at: number, tone: 'accent' | 'danger', label: string): ReactNode => (
    <div
      key={kind}
      className="wave__handle"
      data-tone={tone}
      data-selected={selected === kind}
      style={{ left: `${x(at)}%` }}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={plan.durationMs}
      aria-valuenow={at}
      aria-valuetext={editClock(at)}
      onPointerDown={drag(kind)}
    >
      <span className="wave__grip" />
    </div>
  )

  return (
    <div className="wave" ref={scroller} data-zoomed={zoom > 1}>
      <div className="wave__inner" ref={inner} style={{ width: `${zoom * 100}%` }} onPointerDown={(event) => onSeek(msAt(event.clientX))}>
        <canvas className="wave__canvas" ref={canvas} style={{ width: '100%' }} />
        <div className="wave__trim" style={{ left: 0, width: `${x(plan.start)}%` }} />
        <div className="wave__trim" style={{ left: `${x(plan.end)}%`, right: 0 }} />
        {plan.cuts.map((entry) => (
          <div
            key={entry.id}
            className="wave__cut"
            data-selected={cutIdOf(selected) === entry.id}
            style={{ left: `${x(entry.from)}%`, width: `${x(entry.to) - x(entry.from)}%` }}
            onPointerDown={(event) => {
              event.stopPropagation()
              onSelect(`from:${entry.id}`)
            }}
          >
            <Scissors size={12} />
          </div>
        ))}
        <div className="wave__playhead" style={{ left: `${x(playhead)}%` }} />
        {handle('start', plan.start, 'accent', t('Starts at'))}
        {handle('end', plan.end, 'accent', t('Ends at'))}
        {plan.cuts.flatMap((entry) => [
          handle(`from:${entry.id}`, entry.from, 'danger', t('Start of cut')),
          handle(`to:${entry.id}`, entry.to, 'danger', t('End of cut')),
        ])}
      </div>
    </div>
  )
}

const FIELD_LABELS = (): Record<TagField, string> => ({
  title: t('Title'),
  artist: t('Artist'),
  album: t('Album'),
  albumArtist: t('Album artist'),
  track: t('Track number'),
  disc: t('Disc number'),
  year: t('Year'),
  genre: t('Genre'),
  lyrics: t('Lyrics'),
})

export function FieldInput({
  field,
  values,
  onChange,
}: {
  field: TagField
  values: TagValues
  onChange: (values: TagValues) => void
}) {
  const label = FIELD_LABELS()[field]
  const numeric = field === 'track' || field === 'disc' || field === 'year'
  return (
    <div className="editor__field" data-short={numeric}>
      <label htmlFor={`edit-${field}`}>{label}</label>
      <input
        id={`edit-${field}`}
        className="field-input"
        value={valueOf(values, field)}
        inputMode={numeric ? 'numeric' : undefined}
        spellCheck={false}
        onChange={(event) => onChange({ ...values, fields: { ...values.fields, [field]: event.target.value } })}
      />
    </div>
  )
}

function DetailsForm({ values, onChange }: { values: TagValues; onChange: (values: TagValues) => void }) {
  return (
    <div className="editor__details">
      <CoverEditor cover={values.cover} onChange={(cover) => onChange({ ...values, cover })} placeholder={t('No cover in the file')} />
      <div className="editor__fields">
        {(['title', 'artist', 'album', 'albumArtist'] as TagField[]).map((field) => (
          <FieldInput key={field} field={field} values={values} onChange={onChange} />
        ))}
        <div className="editor__fields-row">
          {(['track', 'disc', 'year'] as TagField[]).map((field) => (
            <FieldInput key={field} field={field} values={values} onChange={onChange} />
          ))}
        </div>
        <FieldInput field="genre" values={values} onChange={onChange} />
        <div className="editor__field">
          <label htmlFor="edit-lyrics">{t('Lyrics')}</label>
          <textarea
            id="edit-lyrics"
            className="field-input editor__lyrics"
            value={valueOf(values, 'lyrics')}
            onChange={(event) => onChange({ ...values, fields: { ...values.fields, lyrics: event.target.value } })}
          />
        </div>
      </div>
      <p className="row__hint">{t('Only what you change is written; everything else in the file stays as it was.')}</p>
    </div>
  )
}

