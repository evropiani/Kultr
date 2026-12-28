import { getClient, describeError, refusedAnswer } from '@/api/subsonic'
import type { Song } from '@/api/types'
import {
  allOffline,
  allOfflineInfo,
  deleteOffline,
  deleteOfflineInfo,
  getAlbum,
  getOffline,
  getSongs,
  offlineIds,
  putOfflineInfo,
  saveOffline,
  type OfflineInfo,
  type OfflineTrack,
} from '@/db'
import {
  deleteFromFolder,
  ensureFolderPermission,
  fileNameFor,
  getStoredFolder,
  listFolder,
  writeToFolder,
  type DirectoryHandle,
} from '@/lib/filesystem'
import { moveIntoAlbums } from './arrange'
import { settings } from '@/store/settings'
import { useAuth } from '@/store/auth'
import { t } from '@/i18n'

/**
 * Offline sync.
 *
 * The important property is that it is *incremental*: running it again over
 * the same albums downloads nothing. What counts as "already downloaded"
 * depends on where the audio went — a row in IndexedDB for browser storage, or
 * an actual file still present for a chosen folder, since the person may have
 * deleted files behind our back.
 */

export interface OfflineProgress {
  done: number
  total: number
  downloaded: number
  skipped: number
  failed: number
  bytes: number
  current: string
}

export interface OfflineSummary extends OfflineProgress {
  errors: string[]
  cancelled: boolean
  destination: 'browser' | 'folder'
}

/** One song of a running download, as the Offline page shows it. */
export interface SongDownload {
  song: Song
  state: 'waiting' | 'loading' | 'done' | 'failed'
  received: number
  /** What the server said it would send; 0 when it didn't say. */
  total: number
  error?: string
}

export interface OfflineOptions {
  signal?: AbortSignal
  onProgress?: (progress: OfflineProgress) => void
  /** The songs that are missing, in the order they are fetched. */
  onQueue?: (songs: Song[]) => void
  onSong?: (id: string, change: Partial<SongDownload>) => void
  /** Re-download even if we already have the track. */
  force?: boolean
}

const infoOf = (song: Song, owner: string | undefined): OfflineInfo => ({
  songId: song.id,
  owner,
  title: song.title,
  artist: song.artist,
  album: song.album,
  duration: song.duration,
  suffix: song.suffix,
})

/**
 * Notes what every download is called while the library still knows it: a
 * song that leaves the server leaves the library with the next sync. Done
 * before each sync, and only for downloads from before Kultr kept this.
 */
export async function rememberDownloads(owner: string | undefined): Promise<void> {
  const [ids, known] = await Promise.all([offlineIds(), allOfflineInfo()])
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length) await putOfflineInfo((await getSongs(unknown)).map((song) => infoOf(song, owner)))
}

/**
 * Whether a stored download is no song but an error the server sent in its
 * place (Kultr up to 1.18 kept those). It counts as not downloaded.
 */
export const isRefusal = (row: OfflineTrack): boolean => /json|xml|html/i.test(row.contentType) || row.size === 0

export class NoFolderChosenError extends Error {
  constructor() {
    super(t('No download folder has been chosen yet.'))
    this.name = 'NoFolderChosenError'
  }
}

/**
 * Work out what still needs downloading.
 *
 * Exported because the UI uses it to label buttons ("Download 12 missing")
 * without starting anything.
 */
export async function pendingDownloads(songs: Song[]): Promise<Song[]> {
  // Halfway through moving, files and notes don't match.
  await arranging
  const known = new Map((await allOffline()).map((row) => [row.songId, row]))
  const destination = settings().offlineDestination

  let filesOnDisk: Set<string> | null = null
  if (destination === 'folder') {
    const handle = await getStoredFolder()
    if (handle && (await ensureFolderPermission(handle))) {
      filesOnDisk = await listFolder(handle)
    }
  }

  return songs.filter((song) => {
    const row = known.get(song.id)
    if (!row || isRefusal(row)) return true
    const where = row.destination ?? 'browser'
    if (where !== destination) return true
    if (where === 'browser') return !row.blob
    // Folder: trust the filesystem, not our own bookkeeping.
    if (!row.fileName) return true
    return filesOnDisk ? !filesOnDisk.has(row.fileName) : false
  })
}

/** Whose album a song is on, so that one with guests on it stays together. */
async function albumArtistOf(song: Pick<Song, 'albumId'>): Promise<string | undefined> {
  return song.albumId ? (await getAlbum(song.albumId).catch(() => undefined))?.artist : undefined
}

let arranging: Promise<void> | null = null

/** Downloads from before 1.24 go into their album folders. Once per start, and before anything touches the files. */
export function arrangeDownloads(): Promise<void> {
  arranging ??= (async () => {
    if (settings().offlineDestination !== 'folder') return
    const folder = await getStoredFolder()
    if (!folder?.whole || !(await ensureFolderPermission(folder))) return
    const rows = (await allOffline()).filter((row) => row.destination === 'folder' && row.fileName && !row.fileName.includes('/'))
    if (!rows.length) return
    const songs = new Map((await getSongs(rows.map((row) => row.songId))).map((song) => [song.id, song]))
    const infos = await allOfflineInfo()
    const { moved, failed } = await moveIntoAlbums(
      folder,
      rows,
      async (row) => {
        const extension = /\.(\w+)$/.exec(row.fileName!)?.[1]
        const song = songs.get(row.songId)
        if (song) return fileNameFor(song, await albumArtistOf(song), extension)
        // No longer in the library: what was noted when it was downloaded.
        const info = infos.get(row.songId)
        return info ? fileNameFor({ ...info, id: row.songId }, undefined, extension) : null
      },
      saveOffline,
    )
    console.info(`[kultr] ${moved} download(s) moved into album folders, ${failed} left where they were`)
  })().catch((err) => {
    // Everything still plays from where it is; the next start tries again.
    console.warn('[kultr] could not sort the downloads into albums', err)
  })
  return arranging
}

/** The whole answer, telling `onBytes` how much of it is there as it comes in. */
async function readAll(response: Response, onBytes: (received: number) => void): Promise<Blob> {
  if (!response.body) return response.blob()
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let received = 0
  let told = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value as BlobPart)
    received += value.byteLength
    // A few times a second is as often as anyone can see it move.
    if (performance.now() - told > 200) {
      told = performance.now()
      onBytes(received)
    }
  }
  return new Blob(parts, { type: response.headers.get('content-type') ?? '' })
}

/** Download the tracks that are not already available offline. */
export async function downloadForOfflineBatch(
  songs: Song[],
  options: OfflineOptions = {},
): Promise<OfflineSummary> {
  const config = settings()
  const destination = config.offlineDestination
  const errors: string[] = []
  await arrangeDownloads()

  let folder: DirectoryHandle | null = null
  if (destination === 'folder') {
    folder = await getStoredFolder()
    if (!folder) throw new NoFolderChosenError()
    if (!(await ensureFolderPermission(folder))) throw new NoFolderChosenError()
  }

  const queue = options.force ? songs : await pendingDownloads(songs)
  const skipped = songs.length - queue.length

  const progress: OfflineProgress = {
    done: 0,
    total: songs.length,
    downloaded: 0,
    skipped,
    failed: 0,
    bytes: 0,
    current: '',
  }
  // Skipped tracks are already accounted for.
  progress.done = skipped
  options.onProgress?.({ ...progress })
  options.onQueue?.(queue)

  const client = getClient()
  const owner = useAuth.getState().activeId ?? undefined
  const concurrency = Math.max(1, Math.min(8, config.offlineConcurrency || 3))
  let cursor = 0
  let cancelled = false

  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      if (options.signal?.aborted) {
        cancelled = true
        return
      }
      const song = queue[cursor++]
      progress.current = song.title
      options.onProgress?.({ ...progress })
      options.onSong?.(song.id, { state: 'loading', total: song.size ?? 0 })

      try {
        const response = await fetch(client.downloadUrl(song.id), {
          credentials: 'omit',
          signal: options.signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        // Navidrome says no with a normal answer that holds an error, not a song.
        const refused = await refusedAnswer(response)
        if (refused) throw refused
        const total = Number(response.headers.get('content-length')) || song.size || 0
        const blob = await readAll(response, (received) => options.onSong?.(song.id, { received, total }))
        if (!blob.size) throw new Error(t('The server sent an empty file.'))

        const record: OfflineTrack = {
          songId: song.id,
          size: blob.size,
          contentType: blob.type || song.contentType || 'audio/mpeg',
          savedAt: Date.now(),
          destination,
        }

        if (destination === 'folder' && folder) {
          const name = fileNameFor(song, await albumArtistOf(song))
          await writeToFolder(folder, name, blob)
          record.fileName = name
        } else {
          record.blob = blob
        }

        await saveOffline(record)
        await putOfflineInfo([infoOf(song, owner)])
        progress.downloaded++
        progress.bytes += blob.size
        options.onSong?.(song.id, { state: 'done', received: blob.size, total: blob.size })
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          cancelled = true
          return
        }
        progress.failed++
        errors.push(`${song.title}: ${describeError(err)}`)
        options.onSong?.(song.id, { state: 'failed', error: describeError(err) })
      } finally {
        progress.done++
        options.onProgress?.({ ...progress })
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker))

  return { ...progress, errors, cancelled, destination }
}

/**
 * Remove downloaded audio, from wherever it was stored. A file in a folder
 * that can't be reached or changed right now stays, and so does its entry:
 * without it nothing would know about the file any more.
 */
export async function removeOfflineBatch(songIds: string[]): Promise<{ removed: number; kept: number }> {
  let removed = 0
  let kept = 0
  let folder: DirectoryHandle | null | undefined
  await arrangeDownloads()
  // A song that got a new id on the server and was downloaded again has two
  // entries for one file. The file goes with the last of them.
  const uses = new Map<string, number>()
  for (const row of await allOffline()) {
    if (row.destination === 'folder' && row.fileName) uses.set(row.fileName, (uses.get(row.fileName) ?? 0) + 1)
  }

  for (const id of songIds) {
    const row = await getOffline(id)
    if (!row) continue
    const shared = row.fileName ? (uses.get(row.fileName) ?? 1) - 1 : 0
    if (row.fileName) uses.set(row.fileName, shared)
    if ((row.destination ?? 'browser') === 'folder' && row.fileName && !shared) {
      if (folder === undefined) {
        const handle = await getStoredFolder()
        folder = handle && (await ensureFolderPermission(handle, true)) ? handle : null
      }
      if (!folder || !(await deleteFromFolder(folder, row.fileName))) {
        kept++
        continue
      }
    }
    await deleteOffline(id)
    await deleteOfflineInfo(id)
    removed++
  }
  return { removed, kept }
}
