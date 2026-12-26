import { Fragment, useState } from 'react'
import { History, ListMusic, ListPlus, ListX, Trash2, X } from 'lucide-react'
import { isForeign, type Song } from '@/api/types'
import { createPlaylistWith } from '@/lib/actions'
import { artUrl } from '@/lib/artwork'
import { formatCount, formatTime } from '@/lib/format'
import { usePlayer } from '@/store/player'
import { useKarouselShown } from '@/connect/shown'
import { useUi } from '@/store/ui'
import { useDismiss } from '@/lib/hooks'
import { usePresence } from '@/lib/motion'
import { Art, Menu, useMenu } from './ui'
import { KAROUSEL_ADDED, KAROUSEL_WAITING, KarouselHeading } from './KarouselHeading'
import { locale, t } from '@/i18n'
import { stationName } from '@/audio/stations'

export function QueuePanel() {
  const open = useUi((state) => state.queueOpen)
  const setQueue = useUi((state) => state.setQueue)
  const player = usePlayer()
  const karousel = useKarouselShown()
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const ref = useDismiss<HTMLElement>(open, () => setQueue(false))
  const { present, leaving } = usePresence(open, 220)
  const saveMenu = useMenu()

  if (!present) return null

  const upcoming = player.queue.slice(player.index + 1)
  const station = player.station
  // What Karousel added goes under its own heading.
  const firstKarousel = upcoming.findIndex((song) => song.kultrKarousel)
  // Waiting to top the queue up; a repeating queue never runs out, so not then.
  const current = player.current()
  const foreign = Boolean(current && isForeign(current))
  const waiting = karousel && player.repeat === 'off' && firstKarousel < 0 && !foreign

  return (
    <aside className="queue glass glass-strong" ref={ref} aria-label={t("Play queue")} data-leaving={leaving}>
      <header className="queue__head">
        <h3>{t("Queue")}</h3>
        <span className="badge">{player.queue.length}</span>
        <button
          className="iconbtn"
          aria-label={t("Save as a playlist")}
          title={t("Save the session as a playlist")}
          disabled={!player.queue.length}
          onClick={(event) => saveMenu.openFrom(event.currentTarget)}
        >
          <ListPlus size={16} />
        </button>
        <Menu
          anchor={saveMenu.anchor}
          onClose={saveMenu.close}
          items={[
            {
              label: t("What you've played, %@", formatCount(player.index + 1, 'track')),
              icon: <History size={15} />,
              disabled: player.index < 0,
              onSelect: () => void saveSession(player.queue.slice(0, player.index + 1)),
            },
            {
              label: t("The whole queue, %@", formatCount(player.queue.length, 'track')),
              icon: <ListMusic size={15} />,
              onSelect: () => void saveSession(player.queue),
            },
          ]}
        />
        <button
          className="iconbtn"
          aria-label={t("Clear everything except the current track")}
          title={t("Clear the queue")}
          onClick={player.clearQueue}
        >
          <ListX size={16} />
        </button>
        <button className="iconbtn" aria-label={t("Close the queue")} onClick={() => setQueue(false)}>
          <X size={16} />
        </button>
      </header>

      <div className="queue__list">
        {player.index >= 0 && player.queue[player.index] ? (
          <>
            <div className="queue__label">{t("Now playing")}</div>
            <QueueItem index={player.index} current />
          </>
        ) : null}

        <div className="queue__label">{t("Up next")}</div>

        {upcoming.length === 0 && !waiting ? (
          <p className="row__hint" style={{ padding: '6px 10px' }}>
            {t("Nothing queued. Tap shuffle twice for Karousel, and music like this keeps playing when the queue runs out.")}</p>
        ) : (
          upcoming.map((_, offset) => {
            const index = player.index + 1 + offset
            return (
              <Fragment key={`${player.queue[index]?.id}-${index}`}>
                {offset === firstKarousel ? (
                  station ? (
                    <KarouselHeading title={stationName(station)} text={t("The station: music that fits, mixed one into the next.")} />
                  ) : (
                    <KarouselHeading text={KAROUSEL_ADDED} />
                  )
                ) : null}
                <QueueItem
                  index={index}
                  draggable
                  dragging={dragIndex === index}
                  dropBefore={dropIndex === index}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={() => setDropIndex(index)}
                  onDrop={() => {
                    if (dragIndex !== null) player.move(dragIndex, index)
                    setDragIndex(null)
                    setDropIndex(null)
                  }}
                  onDragEnd={() => {
                    setDragIndex(null)
                    setDropIndex(null)
                  }}
                />
              </Fragment>
            )
          })
        )}
        {waiting ? <KarouselHeading text={KAROUSEL_WAITING} /> : null}
      </div>
    </aside>
  )
}

function QueueItem({
  index,
  current,
  draggable,
  dragging,
  dropBefore,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  index: number
  current?: boolean
  draggable?: boolean
  dragging?: boolean
  dropBefore?: boolean
  onDragStart?: () => void
  onDragOver?: () => void
  onDrop?: () => void
  onDragEnd?: () => void
}) {
  const player = usePlayer()
  const song = player.queue[index]
  if (!song) return null

  return (
    <div
      className="queue__item"
      data-current={current}
      data-dragging={dragging}
      data-dropbefore={dropBefore}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={(event) => {
        event.preventDefault()
        onDragOver?.()
      }}
      onDrop={(event) => {
        event.preventDefault()
        onDrop?.()
      }}
      onDragEnd={onDragEnd}
      onDoubleClick={() => void player.jumpTo(index)}
    >
      <div className="queue__art">
        <Art src={artUrl(song, 80)} alt={song.album ?? song.title} />
      </div>
      <div className="trackrow__text" style={{ flex: 1, minWidth: 0 }}>
        <span className="trackrow__title">{song.title}</span>
        <span className="trackrow__artist">{song.artist}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
        {formatTime(song.duration)}
      </span>
      {!current ? (
        <button
          className="iconbtn"
          style={{ width: 28, height: 28 }}
          aria-label={t("Remove %@ from the queue", song.title)}
          onClick={() => player.removeAt(index)}
        >
          <Trash2 size={14} />
        </button>
      ) : null}
    </div>
  )
}

/** Keep the session as a playlist, named for when it was. */
async function saveSession(songs: Song[]): Promise<void> {
  const music = songs.filter((song) => !isForeign(song))
  if (!music.length) return
  const when = new Date().toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  await createPlaylistWith(t('Session · %@', when), music.map((song) => song.id))
}
