import { Play, Trash2 } from 'lucide-react'
import { formatBytes, formatTime } from '@/lib/format'
import { useOffline } from '@/store/offline'
import { usePlayer } from '@/store/player'
import type { StrayDownload } from '@/sync/strays'
import { t } from '@/i18n'

/** The downloads whose song is no longer on the server: what they are, to play or delete. */
export function StrayDownloads({ strays, elsewhere }: { strays: StrayDownload[]; elsewhere: number }) {
  const remove = useOffline((state) => state.remove)
  const songs = strays.map((entry) => entry.song)
  const title = t("No longer on your server")

  return (
    <>
      {strays.length ? (
        <section className="glass section" style={{ marginBottom: 20 }}>
          <div className="section__head">
            <h3>{title}</h3>
            <button
              className="pill"
              onClick={() => {
                if (window.confirm(t("Delete these %@ download(s)? They are not on your server any more, so Kultr can't download them again.", strays.length))) {
                  void remove(songs.map((song) => song.id))
                }
              }}
            >
              <Trash2 size={14} />
              {t("Delete all")}</button>
          </div>
          <p className="section__desc">
            {t("These downloads count above, but your server doesn't have them any more: the file was removed there, or the song got a new entry after its file or tags changed.")}</p>
          {strays.map((entry, index) => (
            <div className="row" key={entry.song.id}>
              <div className="row__text">
                <span className="row__label">{entry.song.title}</span>
                <span className="row__hint">
                  {[
                    entry.song.artist,
                    entry.song.album,
                    entry.song.duration ? formatTime(entry.song.duration) : null,
                    formatBytes(entry.size),
                  ].filter(Boolean).join(' · ')}
                </span>
                {entry.newer ? (
                  <span className="row__hint">{t("An older copy: this song is on your server under a new entry.")}</span>
                ) : null}
              </div>
              <div className="row__control">
                <button
                  className="pill pill-icon"
                  aria-label={t("Play %@", entry.song.title)}
                  title={t("Play")}
                  onClick={() => void usePlayer.getState().playNow(songs, index, title)}
                >
                  <Play size={14} fill="currentColor" />
                </button>
                <button
                  className="pill pill-icon"
                  aria-label={t("Delete the download of %@", entry.song.title)}
                  title={t("Delete the download")}
                  onClick={() => {
                    if (!entry.newer && !window.confirm(t("Delete “%@”? It is not on your server any more, so Kultr can't download it again.", entry.song.title))) return
                    void remove([entry.song.id])
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {elsewhere ? (
        <p className="row__hint" style={{ marginBottom: 16 }}>
          {t("%@ of your downloads are from another server. They show up here when you switch to it.", elsewhere)}</p>
      ) : null}
    </>
  )
}
