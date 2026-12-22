import { getClient, NetworkError } from '@/api/subsonic'
import { isLocalClient } from '@/local/client'
import type { SubsonicClient } from '@/api/subsonic'
import type { Album, Song } from '@/api/types'
import {
  allAlbums,
  counts,
  deleteMissing,
  getSyncState,
  putAlbums,
  putAlbumSongs,
  putArtists,
  putGenres,
  putPlaylists,
  setSyncState,
  songCounts,
  songIdsOfAlbums,
  type SyncState,
} from '@/db'
import { readPlaylists } from '@/lib/playlists'
import { rememberDownloads } from './offline'
import { needsReading } from './stale'
import { t } from '@/i18n'

export type SyncPhase =
  | 'idle'
  | 'connecting'
  | 'scanning'
  | 'artists'
  | 'albums'
  | 'songs'
  | 'playlists'
  | 'genres'
  | 'cleanup'
  | 'done'
  | 'error'
  | 'cancelled'

export interface SyncProgress {
  phase: SyncPhase
  message: string
  current: number
  total: number
  /** 0..1 across the whole run, so a single progress bar can show it. */
  percent: number
}

export interface SyncSummary {
  mode: 'full' | 'check'
  startedAt: number
  finishedAt: number
  artists: number
  albums: number
  songs: number
  playlists: number
  genres: number
  albumsAdded: number
  albumsUpdated: number
  albumsRemoved: number
  songsRemoved: number
  upToDate: boolean
  errors: string[]
}

export interface SyncOptions {
  mode: 'full' | 'check'
  includePlaylistContents?: boolean
  concurrency?: number
  /** The profile this library belongs to; recorded with the sync state. */
  owner?: string
  signal?: AbortSignal
  onProgress?: (progress: SyncProgress) => void
}

const ALBUM_PAGE = 500

class Cancelled extends Error {
  constructor() {
    super('Sync cancelled')
    this.name = 'Cancelled'
  }
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Cancelled()
}

/** Run `task` over `items` with a bounded number of parallel requests. */
async function pooled<T>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let cursor = 0
  let failed = false
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (cursor < items.length && !failed) {
      checkAborted(signal)
      const index = cursor++
      try {
        await task(items[index], index)
      } catch (err) {
        // One worker gives up, so they all do.
        failed = true
        throw err
      }
    }
  })
  await Promise.all(workers)
}

/** Enumerate every album on the server, page by page. */
async function fetchAllAlbums(
  client: SubsonicClient,
  report: (current: number) => void,
  signal?: AbortSignal,
): Promise<Album[]> {
  const out: Album[] = []
  for (let offset = 0; ; offset += ALBUM_PAGE) {
    checkAborted(signal)
    const page = await client.getAlbumList2({
      type: 'alphabeticalByName',
      size: ALBUM_PAGE,
      offset,
    })
    out.push(...page)
    report(out.length)
    if (page.length < ALBUM_PAGE) break
    // Safety valve: a misbehaving server that always returns a full page
    // should not spin forever.
    if (offset > 200_000) break
  }
  return out
}

/**
 * Sync the local mirror with the server.
 *
 * `full`  — re-read every album's track list. Slow but exhaustive.
 * `check` — re-read the album index (cheap) and only pull tracks for albums
 *           that are new, whose `changed`/`songCount` moved, or that have been
 *           played since. This is the "is everything up to date?" button.
 */
export async function syncLibrary(options: SyncOptions): Promise<SyncSummary> {
  const { mode, signal } = options
  const concurrency = Math.max(1, Math.min(12, options.concurrency ?? 6))
  const onProgress = options.onProgress ?? (() => {})
  const client = getClient()
  const startedAt = Date.now()
  const errors: string[] = []

  const local = isLocalClient(client)
  // Rough weights so one progress bar moves smoothly across phases. Music on
  // this computer spends its time reading files; the rest is instant.
  const weights = local
    ? { scan: 0.8, artists: 0.02, albums: 0.04, songs: 0.1, playlists: 0.02, genres: 0.02 }
    : { scan: 0, artists: 0.05, albums: 0.15, songs: 0.65, playlists: 0.1, genres: 0.05 }
  let base = 0
  const emit = (phase: SyncPhase, message: string, current: number, total: number, weight: number) => {
    const fraction = total > 0 ? Math.min(1, current / total) : 0
    onProgress({
      phase,
      message,
      current,
      total,
      percent: Math.min(1, base + fraction * weight),
    })
  }

  // Nothing is written once the sync was called off: another library may be on
  // its way into the same store by then.
  const guard = () => checkAborted(signal)

  try {
    emit('connecting', local ? t('Opening your music folders…') : t('Contacting your server…'), 0, 1, 0)
    const info = await client.ping()

    // ---------------------------------------------------------- scanning --
    if (local) {
      emit('scanning', t('Looking for music…'), 0, 1, weights.scan)
      const scan = await client.scan((progress) => {
        emit('scanning', progress.message, progress.current, progress.total || 1, weights.scan)
      }, signal)
      if (scan.unavailable.length) {
        errors.push(
          t('Could not read %@ this time; its music stays in the library until it can be read again.', scan.unavailable.map((folder) => folder.name).join(', ')),
        )
      }
      base += weights.scan
    }

    // ---------------------------------------------------------- artists --
    guard()
    await rememberDownloads(options.owner)

    emit('artists', t('Reading artists…'), 0, 1, weights.artists)
    const artists = await client.getArtists()
    guard()
    await putArtists(artists)
    emit('artists', t('%@ artists', artists.length), 1, 1, weights.artists)
    base += weights.artists

    // ----------------------------------------------------------- albums --
    emit('albums', t('Reading albums…'), 0, 1, weights.albums)
    const albums = await fetchAllAlbums(client, (current) => {
      emit('albums', t('Reading albums… %@', current), current, current + ALBUM_PAGE, weights.albums)
    }, signal)
    const localAlbums = await allAlbums()
    const localById = new Map(localAlbums.map((album) => [album.id, album]))
    const stored = await songCounts(albums.map((album) => album.id))
    const stale = albums.filter(
      (album) => mode === 'full' || needsReading(album, localById.get(album.id), stored.get(album.id) ?? 0),
    )
    const unread = new Set(stale.map((album) => album.id))
    // An album is marked as unread until its songs are in, so that one whose
    // songs don't arrive this time is read again by the next sync.
    guard()
    await putAlbums(
      albums.map((album) => ({ ...album, kultrSongs: unread.has(album.id) ? -1 : stored.get(album.id) ?? 0 })),
    )
    base += weights.albums

    // ------------------------------------------------------------ songs --
    const albumsAdded = albums.filter((album) => !localById.has(album.id)).length
    const albumsUpdated = stale.length - albumsAdded

    let processed = 0
    let songsSeen = 0
    const keepSongIds = new Set<string>()
    const failedAlbums: string[] = []
    let buffer: { id: string; songs: Song[] }[] = []
    let buffered = 0
    let unreachable = 0

    const flush = async () => {
      if (!buffer.length) return
      const batch = buffer
      buffer = []
      buffered = 0
      guard()
      await putAlbumSongs(batch)
    }

    emit('songs', stale.length ? t('Reading tracks…') : t('Tracks already up to date'), 0, stale.length || 1, weights.songs)

    await pooled(
      stale,
      concurrency,
      async (album) => {
        try {
          const detail = await client.getAlbum(album.id)
          if (!detail) throw new Error(t('The server sent no answer for it.'))
          const songs = detail.song ?? []
          for (const song of songs) keepSongIds.add(song.id)
          buffer.push({ id: album.id, songs })
          buffered += songs.length
          songsSeen += songs.length
          unreachable = 0
        } catch (err) {
          // Gone for good, not a hiccup: no point in waiting for every album.
          if (err instanceof NetworkError && ++unreachable >= 12) throw err
          failedAlbums.push(album.id)
          errors.push(`${album.name}: ${err instanceof Error ? err.message : String(err)}`)
        }
        processed++
        if (buffered >= 400 || buffer.length >= 200) await flush()
        if (processed % 5 === 0 || processed === stale.length) {
          emit(
            'songs',
            t('Reading tracks… %@ from %@/%@ albums', songsSeen, processed, stale.length),
            processed,
            stale.length || 1,
            weights.songs,
          )
        }
      },
      signal,
    )
    await flush()
    base += weights.songs

    // -------------------------------------------------------- playlists --
    emit('playlists', t('Reading playlists…'), 0, 1, weights.playlists)
    const playlists = await readPlaylists(client, {
      all: true,
      headersOnly: options.includePlaylistContents === false,
      check: guard,
      onError: (playlist, err) => {
        errors.push(t('Playlist %@: %@', playlist.name, err instanceof Error ? err.message : String(err)))
      },
      onProgress: (done, total) => {
        emit('playlists', t('Reading playlists… %@/%@', done, total), done, total, weights.playlists)
      },
    })
    guard()
    await putPlaylists(playlists)
    base += weights.playlists

    // ----------------------------------------------------------- genres --
    emit('genres', t('Reading genres…'), 0, 1, weights.genres)
    const genres = await client.getGenres()
    guard()
    await putGenres(genres)
    base += weights.genres

    // ---------------------------------------------------------- cleanup --
    emit('cleanup', t('Tidying up…'), 1, 1, 0)
    const albumIds = new Set(albums.map((album) => album.id))
    const artistIds = new Set(artists.map((artist) => artist.id))
    guard()
    const albumsRemoved = await deleteMissing('albums', albumIds)
    await deleteMissing('artists', artistIds)

    // Songs whose album disappeared are gone too. On a full sync we also know
    // every surviving song id, so we can prune precisely. The songs of an
    // album that could not be read this time stay as they are.
    let songsRemoved = 0
    if (mode === 'full') {
      for (const id of await songIdsOfAlbums(failedAlbums)) keepSongIds.add(id)
      guard()
      songsRemoved = await deleteMissing('songs', keepSongIds)
    } else if (albumsRemoved > 0) {
      const survivors = new Set(await songIdsOfAlbums([...albumIds]))
      guard()
      songsRemoved = await deleteMissing('songs', survivors)
    }

    const finalCounts = await counts()
    const newest = albums.reduce<string | undefined>(
      (max, album) => (album.created && (!max || album.created > max) ? album.created : max),
      undefined,
    )

    const previous = await getSyncState()
    const state: SyncState = {
      lastFullSync: mode === 'full' ? startedAt : previous.lastFullSync,
      lastCheck: startedAt,
      counts: finalCounts,
      serverVersion: info.serverVersion ?? info.version,
      serverType: info.type,
      newestAlbumCreated: newest,
      owner: options.owner ?? previous.owner,
      incomplete: failedAlbums.length > 0 || undefined,
    }
    guard()
    await setSyncState(state)

    onProgress({
      phase: 'done',
      message: errors.length
        ? t('Not everything could be read. The next sync tries the rest again.')
        : t("Library up to date"),
      current: 1,
      total: 1,
      percent: 1,
    })

    return {
      mode,
      startedAt,
      finishedAt: Date.now(),
      artists: finalCounts.artists,
      albums: finalCounts.albums,
      songs: finalCounts.songs,
      playlists: finalCounts.playlists,
      genres: finalCounts.genres,
      albumsAdded,
      albumsUpdated: Math.max(0, albumsUpdated),
      albumsRemoved,
      songsRemoved,
      upToDate: mode === 'check' && albumsAdded === 0 && albumsUpdated <= 0 && albumsRemoved === 0 && !errors.length,
      errors,
    }
  } catch (err) {
    if (err instanceof Cancelled || (err as Error)?.name === 'AbortError') {
      onProgress({ phase: 'cancelled', message: t("Sync cancelled"), current: 0, total: 1, percent: 0 })
      throw err
    }
    const message = err instanceof Error ? err.message : String(err)
    onProgress({ phase: 'error', message, current: 0, total: 1, percent: 0 })
    throw err
  }
}

/**
 * Cheap "does the server have anything new?" probe — two requests, no writes.
 * Used for the periodic background check so we do not page the whole index.
 */
export async function quickCheck(): Promise<{ changed: boolean; reason: string }> {
  const client = getClient()
  // Files on this computer are only found by looking, which is what a sync does.
  if (isLocalClient(client)) return { changed: false, reason: t('Music on this computer is read when you sync.') }
  const state = await getSyncState()
  if (state.incomplete) return { changed: true, reason: t('Some albums could not be read the last time.') }
  const newest = await client.getAlbumList2({ type: 'newest', size: 1 })
  const newestCreated = newest[0]?.created
  if (newestCreated && state.newestAlbumCreated && newestCreated > state.newestAlbumCreated) {
    return { changed: true, reason: t('New albums were added to your server.') }
  }
  if (newestCreated && !state.newestAlbumCreated) {
    return { changed: true, reason: t('Local library has never been synced.') }
  }
  try {
    const scan = await client.getScanStatus()
    if (scan.count && state.counts.songs && scan.count !== state.counts.songs) {
      return {
        changed: true,
        reason: t('Server reports %@ tracks, you have %@.', scan.count, state.counts.songs),
      }
    }
  } catch {
    /* getScanStatus needs admin rights on some setups; ignore. */
  }
  return { changed: false, reason: t('Everything matches.') }
}
