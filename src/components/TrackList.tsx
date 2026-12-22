import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  Clock,
  Download,
  FolderDown,
  Heart,
  HardDrive,
  ListPlus,
  MoreHorizontal,
  Play,
  Scissors,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { Song } from '@/api/types'
import { artUrl } from '@/lib/artwork'
import { formatTime, sortKey } from '@/lib/format'
import { useVirtualWindow } from '@/lib/hooks'
import { saveToDisk, shareSong, toggleStarSong } from '@/lib/actions'
import { usePlayer } from '@/store/player'
import { useOffline } from '@/store/offline'
import { useSelection } from '@/store/selection'
import { analyseTrack } from '@/audio/analysis'
import { useToast } from '@/store/ui'
import { Art, Menu, useMenu, type MenuItem } from './ui'
import { isLocalId } from '@/local/files'
import { usePlaylistPicker } from './AddToPlaylist'
import { draggableProps } from './DropZone'
import { useCratePicker } from './Crates'
import { Package } from 'lucide-react'
import { useCanEdit, useEditing } from '@/edit/center'
import { t } from '@/i18n'

export type SortField = 'none' | 'title' | 'artist' | 'album' | 'duration' | 'year' | 'added' | 'plays'

const ROW_HEIGHT = 52

export interface TrackListProps {
  songs: Song[]
  source: string
  /** Hide the album column (album pages already say which album it is). */
  hideAlbum?: boolean
  /**
   * Drop the album/artist column altogether. The title cell already carries
   * the artist, so in a narrow list that column is a second copy of it.
   */
  hideSecondary?: boolean
  /** Show artwork thumbnails per row. */
  showArt?: boolean
  /** Numbering: track numbers on album pages, running index elsewhere. */
  numbering?: 'track' | 'index' | 'none'
  sortable?: boolean
  /** `index` is the song's place in `songs`, however the list is sorted on screen. */
  onRemove?: (song: Song, index: number) => void
  emptyMessage?: string
}

export function TrackList({
  songs,
  source,
  hideAlbum,
  hideSecondary,
  showArt = true,
  numbering = 'index',
  sortable = true,
  onRemove,
  emptyMessage,
}: TrackListProps) {
  const [sort, setSort] = useState<{ field: SortField; desc: boolean }>({ field: 'none', desc: false })
  const containerRef = useRef<HTMLDivElement>(null)
  const selectMany = useSelection((state) => state.selectMany)
  const deselectMany = useSelection((state) => state.deselectMany)
  const selected = useSelection((state) => state.selected)

  // The songs as they are shown, and where each of them is in `songs`.
  const { sorted, places } = useMemo(() => {
    const places = songs.map((_, index) => index)
    if (sort.field === 'none') return { sorted: songs, places }
    const direction = sort.desc ? -1 : 1
    const compare = (a: Song, b: Song): number => {
      switch (sort.field) {
        case 'title':
          return sortKey(a.title).localeCompare(sortKey(b.title)) * direction
        case 'artist':
          return sortKey(a.artist).localeCompare(sortKey(b.artist)) * direction
        case 'album':
          return sortKey(a.album).localeCompare(sortKey(b.album)) * direction
        case 'duration':
          return ((a.duration ?? 0) - (b.duration ?? 0)) * direction
        case 'year':
          return ((a.year ?? 0) - (b.year ?? 0)) * direction
        case 'plays':
          return ((a.playCount ?? 0) - (b.playCount ?? 0)) * direction
        case 'added':
          return (a.created ?? '').localeCompare(b.created ?? '') * direction
        default:
          return 0
      }
    }
    places.sort((a, b) => compare(songs[a], songs[b]))
    return { sorted: places.map((index) => songs[index]), places }
  }, [songs, sort])

  const toggleSort = useCallback((field: SortField) => {
    setSort((previous) =>
      previous.field === field ? { field, desc: !previous.desc } : { field, desc: false },
    )
  }, [])

  // Virtualise long lists; short ones render in full so the page can scroll.
  const virtualise = sorted.length > 120
  const { start, end, offsetTop, totalHeight } = useVirtualWindow(
    virtualise ? sorted.length : 0,
    ROW_HEIGHT,
    containerRef,
  )
  const visible = virtualise ? sorted.slice(start, end) : sorted

  const playFrom = useCallback(
    (index: number) => {
      void usePlayer.getState().playNow(sorted, index, source)
    },
    [sorted, source],
  )

  if (!songs.length) {
    return <p className="row__hint" style={{ padding: '18px 12px' }}>{emptyMessage ?? t("No tracks here yet.")}</p>
  }

  const allSelected = sorted.length > 0 && sorted.every((song) => selected.includes(song.id))
  const someSelected = sorted.some((song) => selected.includes(song.id))

  const header = (
    <div className="tracks__header">
      <button
        className="checkbox"
        role="checkbox"
        aria-checked={allSelected}
        aria-label={allSelected ? t("Deselect all") : t("Select all")}
        data-checked={allSelected || someSelected}
        onClick={() => (allSelected ? deselectMany(sorted) : selectMany(sorted))}
      >
        <Check size={12} strokeWidth={3.5} />
      </button>
      <span>#</span>
      <span>
        {sortable ? <button onClick={() => toggleSort('title')}>{t("Title")}</button> : t("Title")}
      </span>
      <span className="col-album">
        {hideAlbum ? (
          sortable ? (
            <button onClick={() => toggleSort('artist')}>{t("Artist")}</button>
          ) : (
            t("Artist")
          )
        ) : sortable ? (
          <button onClick={() => toggleSort('album')}>{t("Album")}</button>
        ) : (
          t("Album")
        )}
      </span>
      <span style={{ textAlign: 'right' }}>
        {sortable ? (
          <button onClick={() => toggleSort('duration')}>
            <Clock size={13} />
          </button>
        ) : (
          <Clock size={13} />
        )}
      </span>
      <span />
    </div>
  )

  const rows = visible.map((song, index) => {
    const position = virtualise ? start + index : index
    return (
      <TrackRow
        key={`${song.id}-${position}`}
        song={song}
        position={position}
        visibleList={sorted}
        numbering={numbering}
        showArt={showArt}
        hideAlbum={hideAlbum}
        onPlay={() => playFrom(position)}
        onRemove={onRemove ? () => onRemove(song, places[position]) : undefined}
      />
    )
  })

  if (!virtualise) {
    return (
      <div className="tracks" data-secondary={hideSecondary ? 'none' : 'shown'}>
        {header}
        {rows}
      </div>
    )
  }

  return (
    <div className="tracks" data-secondary={hideSecondary ? 'none' : 'shown'}>
      {header}
      <div ref={containerRef} style={{ maxHeight: '62vh', overflow: 'auto' }}>
        <div style={{ height: totalHeight, position: 'relative' }}>
          <div style={{ transform: `translateY(${offsetTop}px)` }}>{rows}</div>
        </div>
      </div>
    </div>
  )
}

function TrackRow({
  song,
  position,
  visibleList,
  numbering,
  showArt,
  hideAlbum,
  onPlay,
  onRemove,
}: {
  song: Song
  position: number
  visibleList: Song[]
  numbering: 'track' | 'index' | 'none'
  showArt: boolean
  hideAlbum?: boolean
  onPlay: () => void
  onRemove?: () => void
}) {
  const currentId = usePlayer((state) => state.current()?.id)
  const playback = usePlayer((state) => state.playback)
  const [starred, setStarred] = useState(Boolean(song.starred))
  // A reused row, or a list that re-read the mirror, brings a new truth.
  useEffect(() => setStarred(Boolean(song.starred)), [song.id, song.starred])
  const menu = useMenu()
  const isCurrent = currentId === song.id

  const isSelected = useSelection((state) => state.selected.includes(song.id))
  const toggleSelect = useSelection((state) => state.toggle)
  const offlineIds = useOffline((state) => state.ids)
  const download = useOffline((state) => state.download)
  const removeOffline = useOffline((state) => state.remove)
  const isOffline = offlineIds.has(song.id)
  const canEdit = useCanEdit(song)

  const items: MenuItem[] = [
    {
      label: t("Play next"),
      icon: <Play size={15} />,
      onSelect: () => usePlayer.getState().enqueue([song], 'next'),
    },
    {
      label: t("Add to queue"),
      icon: <ListPlus size={15} />,
      onSelect: () => usePlayer.getState().enqueue([song], 'end'),
    },
    {
      label: t("Add to playlist…"),
      icon: <ListPlus size={15} />,
      onSelect: () => usePlaylistPicker.getState().show([song.id]),
      separatorBefore: true,
    },
    {
      label: starred ? t("Remove from favourites") : t("Add to favourites"),
      icon: <Heart size={15} />,
      onSelect: async () => setStarred(await toggleStarSong(song, starred)),
    },
    {
      label: t("Analyse for InjeKt"),
      icon: <Sparkles size={15} />,
      separatorBefore: true,
      onSelect: async () => {
        useToast.getState().show(t("Analysing “%@”…", song.title), 'info')
        const result = await analyseTrack(song, { force: true })
        useToast
          .getState()
          .show(
            result
              ? t("%@: %@ BPM, key %@ (%@)", song.title, result.bpm.toFixed(0), result.keyName, result.camelot)
              : isLocalId(song.id)
                ? t("Analysis failed — the file could not be read.")
                : t("Analysis failed — check the connection to your server."),
            result ? 'success' : 'error',
          )
      },
    },
    isOffline
      ? {
          label: t("Remove download"),
          icon: <Trash2 size={15} />,
          onSelect: () => void removeOffline([song.id]),
        }
      : {
          label: t("Sync offline"),
          icon: <FolderDown size={15} />,
          onSelect: () => void download([song], song.title),
        },
    {
      label: t("Save file to disk"),
      icon: <Download size={15} />,
      onSelect: () => saveToDisk(song),
      separatorBefore: true,
    },
    { label: t("Add to a crate…"), icon: <Package size={15} />, onSelect: () => useCratePicker.getState().show({ kind: 'songs', songs: [song] }) },
    { label: t("Copy share link"), icon: <Share2 size={15} />, onSelect: () => void shareSong(song) },
  ].filter((item) => {
    // A file on this computer is already offline, and has no server to share it from.
    if (!isLocalId(song.id)) return true
    return ![t('Sync offline'), t('Remove download'), t('Copy share link')].includes(item.label)
  })

  if (canEdit) {
    items.push({
      label: t('Edit song…'),
      icon: <Scissors size={15} />,
      separatorBefore: true,
      onSelect: () => useEditing.getState().edit(song),
    })
  }

  if (onRemove) {
    items.push({
      label: t("Remove from this list"),
      icon: <Trash2 size={15} />,
      danger: true,
      separatorBefore: true,
      onSelect: onRemove,
    })
  }

  const number = numbering === 'track' ? song.track ?? position + 1 : position + 1

  // Dragging a selected row carries the whole selection; an unselected one
  // carries just itself, which is what people expect from a file manager.
  const dragPayload = () => {
    const state = useSelection.getState()
    return state.selected.includes(song.id) ? state.selectedSongs() : [song]
  }

  return (
    <div
      className="trackrow"
      data-current={isCurrent}
      data-selected={isSelected}
      onDoubleClick={onPlay}
      onContextMenu={menu.open}
      {...draggableProps(song.title, 'songs', dragPayload)}
    >
      <button
        className="checkbox"
        role="checkbox"
        aria-checked={isSelected}
        aria-label={t("Select %@", song.title)}
        data-checked={isSelected}
        onClick={(event) => {
          event.stopPropagation()
          toggleSelect(song, { range: visibleList, shift: event.shiftKey })
        }}
      >
        <Check size={12} strokeWidth={3.5} />
      </button>

      <div className="trackrow__index" style={{ position: 'relative' }}>
        {isCurrent ? (
          <span className="playingbars" data-paused={playback !== 'playing'}>
            <span />
            <span />
            <span />
          </span>
        ) : (
          <>
            {numbering !== 'none' ? <span data-playable="true">{number}</span> : null}
            <button
              className="trackrow__indexplay"
              onClick={onPlay}
              aria-label={t("Play %@", song.title)}
              style={numbering === 'none' ? { display: 'block', position: 'static' } : undefined}
            >
              <Play size={14} fill="currentColor" />
            </button>
          </>
        )}
      </div>

      <div className="trackrow__main">
        {showArt ? (
          <div className="trackrow__art">
            <Art src={artUrl(song, 80)} alt={song.album ?? song.title} />
          </div>
        ) : null}
        <div className="trackrow__text">
          <span className="trackrow__title">{song.title}</span>
          {song.artistId ? (
            <Link className="trackrow__artist" to={`/artist/${encodeURIComponent(song.artistId)}`}>
              {song.artist}
            </Link>
          ) : (
            <span className="trackrow__artist">{song.artist}</span>
          )}
        </div>
      </div>

      <span className="col-album trackrow__album">
        {hideAlbum ? (
          song.artist
        ) : song.albumId ? (
          <Link className="trackrow__album" to={`/album/${encodeURIComponent(song.albumId)}`}>
            {song.album}
          </Link>
        ) : (
          song.album
        )}
      </span>

      <span className="trackrow__badges">
        {isOffline ? (
          <span title={t("Stored offline")} style={{ display: 'inline-flex', color: 'var(--success)' }}>
            <HardDrive size={12} />
          </span>
        ) : null}
        <button
          className="iconbtn"
          data-active={starred}
          aria-label={starred ? t("Remove from favourites") : t("Add to favourites")}
          onClick={async () => setStarred(await toggleStarSong(song, starred))}
          style={{ width: 28, height: 28, opacity: starred ? 1 : undefined }}
        >
          <Heart size={14} fill={starred ? 'currentColor' : 'none'} />
        </button>
        {formatTime(song.duration)}
      </span>

      <div className="trackrow__actions">
        <button
          className="iconbtn trackrow__more"
          aria-label={t("More options for %@", song.title)}
          onClick={(event) => menu.open(event)}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>

      <Menu anchor={menu.anchor} items={items} onClose={menu.close} />
    </div>
  )
}
