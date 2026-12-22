import type { Song } from '@/api/types'
import type { OfflineInfo } from '@/db'

/**
 * Downloads without a song in the library.
 *
 * Navidrome gives a song a new id when its file moved or its tags changed in
 * a way it doesn't recognise, and drops the ones whose files are gone. The
 * library follows with the next sync; the download stays, because deleting
 * someone's file for them is not Kultr's call. These are those.
 */
export interface Strays {
  /** No longer (or not) in the library of the server in use. */
  gone: string[]
  /** Downloaded from another server than the one in use. */
  elsewhere: string[]
}

export function findStrays(
  downloads: string[],
  library: ReadonlySet<string>,
  infos: ReadonlyMap<string, OfflineInfo>,
  active: string | undefined,
): Strays {
  const strays: Strays = { gone: [], elsewhere: [] }
  for (const id of downloads) {
    if (library.has(id)) continue
    const owner = infos.get(id)?.owner
    if (owner !== undefined && owner !== active) strays.elsewhere.push(id)
    else strays.gone.push(id)
  }
  return strays
}

const plain = (text: string | undefined): string =>
  (text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The same song in the library under another id, for each of these downloads that has one. */
export function newerCopies(infos: OfflineInfo[], library: Song[]): Map<string, Song> {
  const wanted = new Set(infos.map((info) => plain(info.title)).filter(Boolean))
  const byTitle = new Map<string, Song[]>()
  for (const song of library) {
    const title = plain(song.title)
    if (wanted.has(title)) byTitle.set(title, [...(byTitle.get(title) ?? []), song])
  }
  const found = new Map<string, Song>()
  for (const info of infos) {
    const artist = plain(info.artist)
    // Without an artist a title says too little: "Intro" is on a hundred albums.
    if (!artist) continue
    const same = (byTitle.get(plain(info.title)) ?? []).filter((song) => plain(song.artist) === artist)
    const song = same.find((candidate) => plain(candidate.album) === plain(info.album)) ?? same[0]
    if (song) found.set(info.songId, song)
  }
  return found
}
