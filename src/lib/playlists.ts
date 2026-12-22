import type { SubsonicClient } from '@/api/subsonic'
import type { Playlist, Song } from '@/api/types'
import { allPlaylists, putPlaylists } from '@/db'
import { playlistIndex } from './playlistIndex'

/**
 * Playlists on the server and their copies in the local library.
 */

/**
 * Removes the entry at `index` of the playlist as it is shown. Subsonic
 * removes by position, and the playlist may have changed on another device
 * since it was read, so the position is looked up in the server's own list.
 */
export async function removeFromPlaylist(client: SubsonicClient, playlistId: string, shown: Song[], index: number): Promise<void> {
  const current = await client.getPlaylist(playlistId)
  const at = playlistIndex(shown, index, current?.entry ?? [])
  if (at >= 0) await client.updatePlaylist({ playlistId, songIndexToRemove: [at] })
}

export interface ReadPlaylistsOptions {
  /** Read every playlist's songs, not only those of the playlists that changed. */
  all?: boolean
  /** Leave the songs as they are stored; only names, counts and dates are read. */
  headersOnly?: boolean
  onError?: (playlist: Playlist, err: unknown) => void
  onProgress?: (done: number, total: number) => void
  /** Throws when the reading was called off. */
  check?: () => void
}

/**
 * The server's playlists, each with its songs. The list itself comes without
 * them, so they are read one by one, and one that can't be read right now
 * keeps the songs stored for it (and is read again next time).
 */
export async function readPlaylists(client: SubsonicClient, options: ReadPlaylistsOptions = {}): Promise<Playlist[]> {
  const check = options.check ?? (() => {})
  const list = await client.getPlaylists()
  const stored = new Map((await allPlaylists()).map((playlist) => [playlist.id, playlist]))
  const out = [...list]
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < list.length) {
      check()
      const at = next++
      const playlist = list[at]
      const before = stored.get(playlist.id)
      const same = Boolean(before?.entry) && before?.changed === playlist.changed && before?.songCount === playlist.songCount
      if (options.headersOnly) {
        out[at] = before?.entry ? { ...playlist, entry: before.entry } : playlist
      } else if (same && !options.all) {
        out[at] = { ...playlist, entry: before?.entry }
      } else {
        try {
          const full = await client.getPlaylist(playlist.id)
          if (full) out[at] = { ...full, entry: full.entry ?? [] }
        } catch (err) {
          options.onError?.(playlist, err)
          // Keeping its old date marks it as still to be read.
          if (before?.entry) out[at] = { ...playlist, entry: before.entry, changed: before.changed }
        }
      }
      options.onProgress?.(++done, list.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  check()
  return out
}

/** Bring the stored playlists up to date: only the ones that changed are read. */
export async function refreshPlaylists(client: SubsonicClient): Promise<void> {
  await putPlaylists(await readPlaylists(client))
}
