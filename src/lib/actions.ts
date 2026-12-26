import { getClient, maybeClient, describeError } from '@/api/subsonic'
import type { Album, Artist, Song } from '@/api/types'
import { patchAlbum, patchArtist, patchSong, putPlaylist } from '@/db'
import { usePlayer } from '@/store/player'
import { useToast } from '@/store/ui'
import { isLocalId, localBlob } from '@/local/files'
import { t } from '@/i18n'

/**
 * Keep the in-memory queue in step with a write.
 *
 * Without this the queue still holds the pre-toggle copy of the song, so the
 * player bar and the queue panel disagree with the rest of the app until the
 * next sync — and any component deriving its state from `song.starred` snaps
 * back the moment it re-reads it.
 */
function patchQueue(songId: string, patch: Partial<Song>): void {
  const state = usePlayer.getState()
  if (!state.queue.some((song) => song.id === songId)) return
  usePlayer.setState({
    queue: state.queue.map((song) => (song.id === songId ? { ...song, ...patch } : song)),
    unshuffled:
      state.unshuffled?.map((song) => (song.id === songId ? { ...song, ...patch } : song)) ?? null,
  })
}

/**
 * Star/unstar, writing through to the server and the local mirror.
 *
 * Pass `isStarred` — what the heart on screen currently shows — whenever the
 * caller keeps its own state. The object a list or page was rendered with is
 * not updated by a toggle, so deciding from `song.starred` alone made the
 * second click star it again instead of removing it.
 */
export async function toggleStarSong(song: Song, isStarred = Boolean(song.starred)): Promise<boolean> {
  const starred = isStarred
  // Somebody else's, playing here for a while: it isn't in this library.
  if (song.kultrVisit) return starred
  try {
    const client = getClient()
    if (starred) await client.unstar({ id: song.id })
    else await client.star({ id: song.id })
    const value = starred ? undefined : new Date().toISOString()
    await patchSong(song.id, { starred: value })
    patchQueue(song.id, { starred: value })
    return !starred
  } catch (err) {
    useToast.getState().show(describeError(err), 'error')
    return starred
  }
}

export async function toggleStarAlbum(album: Album, isStarred = Boolean(album.starred)): Promise<boolean> {
  const starred = isStarred
  try {
    const client = getClient()
    if (starred) await client.unstar({ albumId: album.id })
    else await client.star({ albumId: album.id })
    await patchAlbum(album.id, { starred: starred ? undefined : new Date().toISOString() })
    return !starred
  } catch (err) {
    useToast.getState().show(describeError(err), 'error')
    return starred
  }
}

export async function toggleStarArtist(artist: Artist, isStarred = Boolean(artist.starred)): Promise<boolean> {
  const starred = isStarred
  try {
    const client = getClient()
    if (starred) await client.unstar({ artistId: artist.id })
    else await client.star({ artistId: artist.id })
    await patchArtist(artist.id, { starred: starred ? undefined : new Date().toISOString() })
    return !starred
  } catch (err) {
    useToast.getState().show(describeError(err), 'error')
    return starred
  }
}

/** Save the original file to the user's disk. */
export function saveToDisk(song: Song): void {
  const name = `${song.artist ?? 'Unknown'} - ${song.title}`
  const click = (href: string, fileName: string) => {
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.download = fileName
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }
  // A song on this computer is saved as a copy of its own file.
  if (isLocalId(song.id)) {
    void localBlob(song)
      .then((blob) => {
        const url = URL.createObjectURL(blob)
        click(url, song.suffix ? `${name}.${song.suffix}` : name)
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      })
      .catch((err) => useToast.getState().show(describeError(err), 'error'))
    return
  }
  const client = maybeClient()
  if (!client) return
  click(client.downloadUrl(song.id), name)
}

export async function addToPlaylist(playlistId: string, songIds: string[]): Promise<boolean> {
  try {
    await getClient().updatePlaylist({ playlistId, songIdToAdd: songIds })
    useToast
      .getState()
      .show(
        songIds.length === 1 ? t("Added to playlist.") : t("Added %@ tracks to playlist.", songIds.length),
        'success',
      )
    return true
  } catch (err) {
    useToast.getState().show(describeError(err), 'error')
    return false
  }
}

export async function createPlaylistWith(name: string, songIds: string[]): Promise<string | null> {
  try {
    const client = getClient()
    const playlist = await client.createPlaylist(name, songIds)
    // Into the library straight away, rather than at the next sync.
    if (playlist?.id) {
      const full = await client.getPlaylist(playlist.id).catch(() => null)
      if (full) await putPlaylist(full)
    }
    useToast.getState().show(t("Created “%@”.", name), 'success')
    return playlist?.id ?? null
  } catch (err) {
    useToast.getState().show(describeError(err), 'error')
    return null
  }
}

/** Copy a shareable link if the server allows sharing, otherwise the app URL. */
export async function shareSong(song: Song): Promise<void> {
  try {
    const share = await getClient().createShare([song.id], song.title)
    if (share?.url) {
      await navigator.clipboard.writeText(share.url)
      useToast.getState().show(t("Share link copied to the clipboard."), 'success')
      return
    }
    throw new Error('no share url')
  } catch {
    useToast
      .getState()
      .show(t("Sharing is not enabled on this server. Ask your admin to turn it on in Navidrome."), 'warning')
  }
}
