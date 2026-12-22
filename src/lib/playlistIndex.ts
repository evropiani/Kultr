import type { Song } from '@/api/types'

/**
 * Where in `current` (the playlist as the server has it now) the entry at
 * `index` of `shown` is. A playlist can hold a song several times, so it is
 * the same copy of it, counted from the start. -1 when it is gone already.
 */
export function playlistIndex(shown: Pick<Song, 'id'>[], index: number, current: Pick<Song, 'id'>[]): number {
  const id = shown[index]?.id
  if (id === undefined) return -1
  let copy = shown.slice(0, index).filter((song) => song.id === id).length
  return current.findIndex((song) => song.id === id && copy-- === 0)
}
