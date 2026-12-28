import { memo, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, FolderDown, HardDrive, Loader2, Music, Trash2, X } from 'lucide-react'
import type { Song } from '@/api/types'
import { formatBytes } from '@/lib/format'
import { makesOwnFolder, supportsFolderDownloads } from '@/lib/filesystem'
import { countPending, useOffline } from '@/store/offline'
import type { SongDownload } from '@/sync/offline'
import { Modal } from './ui'
import { isLocalId } from '@/local/files'
import { t } from '@/i18n'

/**
 * "Sync offline" button.
 *
 * It reports how much is actually missing rather than just saying "download",
 * so pressing it a second time visibly does nothing — which is the behaviour
 * people expect from a sync button.
 */
export function OfflineButton({
  songs,
  label,
  className = 'pill',
  compact,
}: {
  songs: Song[]
  label?: string
  className?: string
  compact?: boolean
}) {
  const download = useOffline((state) => state.download)
  const running = useOffline((state) => state.running)
  const ids = useOffline((state) => state.ids)
  const [pending, setPending] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!songs.length) {
      setPending(0)
      return
    }
    void countPending(songs).then((count) => {
      if (!cancelled) setPending(count)
    })
    return () => {
      cancelled = true
    }
  }, [songs, ids])

  const complete = pending === 0 && songs.length > 0
  // Music on this computer needs no downloading.
  if (songs.length && songs.every((song) => isLocalId(song.id))) return null
  const title = complete
    ? t('Every track here is already downloaded')
    : pending === null
      ? t('Download these tracks for offline playback')
      : pending === 1
        ? t('Download 1 track that is not stored yet')
        : t('Download %@ tracks that are not stored yet', pending)

  return (
    <button
      className={className}
      disabled={running || !songs.length}
      data-active={complete || undefined}
      title={title}
      onClick={() => void download(songs, label)}
    >
      {running ? (
        <Loader2 size={14} className="spin" />
      ) : complete ? (
        <Check size={14} />
      ) : (
        <FolderDown size={14} />
      )}
      {compact ? null : complete ? t("Offline") : t("Sync offline")}
      {!compact && pending ? <span className="badge" style={{ height: 18 }}>{pending}</span> : null}
    </button>
  )
}

/** Live progress for a running offline sync, shown in the sidebar footer. */
export function OfflineProgressBar() {
  const { running, progress, cancel } = useOffline()
  const navigate = useNavigate()
  if (!running || !progress) return null
  const percent = progress.total ? (progress.done / progress.total) * 100 : 0

  return (
    <div className="sidebar__server" style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <FolderDown size={13} />
        <strong style={{ flex: 1 }}>{t("Downloading…")}</strong>
        <button className="iconbtn" style={{ width: 22, height: 22 }} aria-label={t("Stop")} onClick={cancel}>
          <X size={13} />
        </button>
      </div>
      <div className="syncbar" style={{ height: 5 }}>
        <div className="syncbar__fill" style={{ width: `${Math.max(3, percent)}%` }} />
      </div>
      <button className="dl-more" title={t("Show every song")} onClick={() => navigate('/downloads')}>
        <span>{progress.done}/{progress.total} · {formatBytes(progress.bytes)}</span>
        <span>{progress.current}</span>
      </button>
    </div>
  )
}

/** One song of a download: its own bar while it comes in, then how it went. */
const DownloadRow = memo(function DownloadRow({ id }: { id: string }) {
  const one = useOffline((state) => state.downloads.get(id))
  if (!one) return null
  const { song, state, received, total, error } = one
  const percent = total ? Math.min(100, Math.round((received / total) * 100)) : 0
  return (
    <div className="dl-row" data-state={state}>
      <span className="dl-row__icon">
        {state === 'loading' ? <Loader2 size={14} className="spin" /> : state === 'done' ? <Check size={14} /> : state === 'failed' ? <X size={14} /> : null}
      </span>
      <div className="row__text">
        <span className="row__label">{song.title}</span>
        <span className="row__hint">{[song.artist, song.album].filter(Boolean).join(' · ')}</span>
        {state === 'loading' ? (
          <div
            className="syncbar"
            role="progressbar"
            aria-label={song.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="syncbar__fill" style={{ width: `${percent}%` }} />
          </div>
        ) : null}
      </div>
      <span className="dl-row__state">
        {state === 'loading'
          ? total
            ? <>{percent} %<small>{t("%@ of %@", formatBytes(received), formatBytes(total))}</small></>
            : formatBytes(received)
          : state === 'done'
            ? formatBytes(received)
            : state === 'failed'
              ? error
              : t("Waiting")}
      </span>
    </div>
  )
})

/** Every song of the running download, on the Offline page: loading first, then what is next, then what is done. */
export function DownloadList() {
  const running = useOffline((state) => state.running)
  const progress = useOffline((state) => state.progress)
  const turn = useOffline((state) => state.turn)
  const cancel = useOffline((state) => state.cancel)
  const clear = useOffline((state) => state.clearDownloads)

  const { order, failed } = useMemo(() => {
    const by: Record<SongDownload['state'], string[]> = { loading: [], failed: [], waiting: [], done: [] }
    for (const [id, one] of useOffline.getState().downloads) by[one.state].push(id)
    return { order: [...by.loading, ...by.failed, ...by.waiting, ...by.done.reverse()], failed: by.failed.length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn])

  if (!order.length) return null
  const percent = progress?.total ? (progress.done / progress.total) * 100 : 0

  return (
    <section className="glass section" style={{ marginBottom: 20 }}>
      <div className="section__head">
        <h3>{running ? t("Downloading %@ of %@", progress?.done ?? 0, progress?.total ?? 0) : t("%@ song(s) could not be downloaded", failed)}</h3>
        <button className="pill" onClick={running ? cancel : clear}>
          <X size={14} />
          {running ? t("Stop") : t("Close")}
        </button>
      </div>
      {running ? (
        <>
          <div className="syncbar">
            <div className="syncbar__fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="section__desc" style={{ marginTop: 8 }}>
            {[formatBytes(progress?.bytes ?? 0), failed ? t("%@ failed", failed) : null].filter(Boolean).join(' · ')}
          </p>
        </>
      ) : (
        <p className="section__desc">{t("“Sync offline” tries them again.")}</p>
      )}
      <div className="dl-list">
        {order.map((id) => (
          <DownloadRow key={id} id={id} />
        ))}
      </div>
    </section>
  )
}

/**
 * Asked once, the first time anything is downloaded: browser storage, or a
 * folder on disk. Only shown where the browser can actually do both.
 */
export function OfflineDestinationPrompt() {
  const pending = useOffline((state) => state.pending)
  const chooseDestination = useOffline((state) => state.chooseDestination)
  const dismissPrompt = useOffline((state) => state.dismissPrompt)

  return (
    <Modal open={Boolean(pending)} onClose={dismissPrompt} title={t("Where should downloads go?")}>
      <p className="row__hint" style={{ marginBottom: 16 }}>
        {t("%@ track(s) are about to be downloaded. You can change this later in Settings → Offline.", pending?.length ?? 0)}</p>

      <div style={{ display: 'grid', gap: 8 }}>
        <button className="login__profile" onClick={() => void chooseDestination('folder')}>
          <FolderDown size={17} />
          <span style={{ flex: 1, minWidth: 0 }}>
            {t("A folder on this device")}<small>
              {t("You pick the folder once. Files land there with readable names, so other apps can play them too.")}</small>
          </span>
        </button>

        {makesOwnFolder() ? (
          <button className="login__profile" onClick={() => void chooseDestination('own')}>
            <Music size={17} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {t("Kultr's own folder")}<small>
                {t("Nothing to choose: Kultr makes a folder called Kultr in your Music folder and saves everything there.")}</small>
            </span>
          </button>
        ) : (
          <button className="login__profile" onClick={() => void chooseDestination('browser')}>
            <HardDrive size={17} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {t("Inside this browser")}<small>
                {t("Nothing to choose, works everywhere — but the files are only reachable from Kultr, and the browser may evict them if storage runs low.")}</small>
            </span>
          </button>
        )}
      </div>

      {!supportsFolderDownloads() ? (
        <p className="row__hint" style={{ marginTop: 14 }}>
          {t("This browser cannot write to a folder, so only browser storage is available. Chrome, Edge and other Chromium browsers can.")}</p>
      ) : null}
    </Modal>
  )
}

/** Remove-downloads button, paired with OfflineButton where it makes sense. */
export function RemoveOfflineButton({ songs }: { songs: Song[] }) {
  const remove = useOffline((state) => state.remove)
  const ids = useOffline((state) => state.ids)
  const stored = songs.filter((song) => ids.has(song.id))
  if (!stored.length) return null

  return (
    <button
      className="pill"
      title={t("Delete %@ downloaded track(s)", stored.length)}
      onClick={() => void remove(stored.map((song) => song.id))}
    >
      <Trash2 size={14} />
      {t("Remove downloads")}</button>
  )
}
