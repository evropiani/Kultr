import type { Song } from '@/api/types'
import { getClient, SubsonicApiError } from '@/api/subsonic'
import { allOfflineInfo, allSongs, getOffline, getSyncState, offlineIds, putOfflineInfo, putSongs, type OfflineInfo } from '@/db'
import { ensureFolderPermission, getStoredFolder, readFromFolder } from '@/lib/filesystem'
import { findStrays, newerCopies } from '@/lib/strays'
import { blobSource, readTags } from '@/local/tags'
import { isLocalProfile, useAuth } from '@/store/auth'
import { t } from '@/i18n'

/** A download whose song the library no longer has. */
export interface StrayDownload {
  /** What Kultr still knows of it, as a song that can be played. */
  song: Song
  size: number
  fileName?: string
  savedAt: number
  /** The same song in the library, under a new id. */
  newer?: Song
}

/**
 * The downloads that are no longer on the server in use, and how many come
 * from another server. Nothing while the library hasn't been read once:
 * every download would look gone.
 */
export async function strayDownloads(): Promise<{ gone: StrayDownload[]; elsewhere: number }> {
  const nothing = { gone: [], elsewhere: 0 }
  const { activeId, activeProfile } = useAuth.getState()
  if (isLocalProfile(activeProfile())) return nothing
  if (!(await getSyncState()).lastFullSync) return nothing

  const [ids, library, infos] = await Promise.all([offlineIds(), allSongs(), allOfflineInfo()])
  const strays = findStrays(ids, new Set(library.map((song) => song.id)), infos, activeId ?? undefined)

  const gone: { info: OfflineInfo; row: NonNullable<Awaited<ReturnType<typeof getOffline>>> }[] = []
  for (const id of strays.gone) {
    const row = await getOffline(id)
    if (!row) continue
    gone.push({ row, info: infos.get(id) ?? (await infoFromFile(id, row)) })
  }
  const newer = newerCopies(gone.map((entry) => entry.info), library)
  return {
    gone: gone
      .map(({ info, row }) => ({
        song: {
          id: info.songId,
          title: info.title,
          artist: info.artist,
          album: info.album,
          duration: info.duration,
          suffix: info.suffix,
          contentType: row.contentType,
          size: row.size,
          kultrOffline: true,
        },
        size: row.size,
        fileName: row.fileName,
        savedAt: row.savedAt,
        newer: newer.get(info.songId),
      }))
      .sort((a, b) => (a.song.artist ?? '').localeCompare(b.song.artist ?? '') || a.song.title.localeCompare(b.song.title)),
    elsewhere: strays.elsewhere.length,
  }
}

/** A download from before Kultr kept the names: what its own tags say, else its file's name. */
async function infoFromFile(id: string, row: NonNullable<Awaited<ReturnType<typeof getOffline>>>): Promise<OfflineInfo> {
  const suffix = row.fileName?.split('.').pop()?.toLowerCase() ?? SUFFIXES.find(([type]) => row.contentType.includes(type))?.[1]
  const info: OfflineInfo = {
    songId: id,
    title: row.fileName?.split('/').pop()?.replace(/\.[^.]+$/, '') ?? t('Unknown song'),
    suffix,
  }
  try {
    let blob = row.blob
    if (!blob && row.fileName) {
      const folder = await getStoredFolder()
      if (folder && (await ensureFolderPermission(folder))) blob = (await readFromFolder(folder, row.fileName)) ?? undefined
    }
    // The folder can't be read right now. The names may come another time.
    if (!blob) return info
    const tags = await readTags(blobSource(blob), suffix ?? 'mp3')
    if (tags.title) info.title = tags.title
    info.artist = tags.artist
    info.album = tags.album
    info.duration = tags.durationMs ? Math.round(tags.durationMs / 1000) : undefined
    await putOfflineInfo([info])
  } catch {
    // Not a file Kultr can read; its name has to do.
  }
  return info
}

const SUFFIXES: [string, string][] = [
  ['flac', 'flac'],
  ['mp4', 'm4a'],
  ['m4a', 'm4a'],
  ['ogg', 'ogg'],
  ['opus', 'opus'],
  ['wav', 'wav'],
  ['aiff', 'aiff'],
  ['mpeg', 'mp3'],
]

/**
 * Asks the server about songs the library doesn't have, in case only the
 * library is behind. The ones the server does have go back into the library.
 * A song's own entry isn't enough to go by: Navidrome keeps it for files that
 * are gone, only the album leaves it out. Returns the ids that were found.
 */
export async function askForStrays(ids: string[], signal?: AbortSignal): Promise<Set<string>> {
  const client = getClient()
  const found = new Set<string>()
  const albums = new Map<string, Promise<Song[]>>()
  const queue = ids.slice(0, 100)
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (signal?.aborted) return
      try {
        const albumId = (await client.getSong(id))?.albumId
        if (!albumId) continue
        if (!albums.has(albumId)) albums.set(albumId, client.getAlbum(albumId).then((album) => album?.song ?? []))
        const song = (await albums.get(albumId)!).find((candidate) => candidate.id === id)
        if (!song || signal?.aborted) continue
        await putSongs([song])
        found.add(id)
      } catch (err) {
        // "Not found" is the answer that was expected. Without a server
        // there is nothing more to ask.
        if (!(err instanceof SubsonicApiError)) return
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return found
}
