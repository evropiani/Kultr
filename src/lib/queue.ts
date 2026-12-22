import type { Song } from '@/api/types'

/** The queue's rules, apart from the player so they can be tested. */

export type RepeatMode = 'off' | 'all' | 'one'

/** What a saved session keeps: at most this many songs around the one playing. */
const SESSION_SONGS = 500

/** The part of a long queue that is saved: the song playing, some before it, the most after it. */
export function sessionWindow<T>(queue: T[], index: number): { queue: T[]; index: number } {
  if (queue.length <= SESSION_SONGS) return { queue, index }
  const from = Math.max(0, Math.min(index - 100, queue.length - SESSION_SONGS))
  return { queue: queue.slice(from, from + SESSION_SONGS), index: index - from }
}

/** The queue position played after this one, or null at the end of the queue. */
export function nextIndex(state: { queue: unknown[]; index: number; repeat: RepeatMode }): number | null {
  if (!state.queue.length) return null
  if (state.repeat === 'one') return state.index
  if (state.index + 1 < state.queue.length) return state.index + 1
  return state.repeat === 'all' ? 0 : null
}

/** The order before shuffling with `songs` added too, where they were added in the queue. */
export function addToUnshuffled(unshuffled: Song[] | null, songs: Song[], current: Song | null, position: 'next' | 'end'): Song[] | null {
  if (!unshuffled) return null
  const order = [...unshuffled]
  const at = position === 'next' ? positionOf(order, current) : -1
  const karouselFrom = order.findIndex((song) => song.kultrKarousel)
  if (at >= 0) order.splice(at + 1, 0, ...songs)
  else if (karouselFrom >= 0) order.splice(karouselFrom, 0, ...songs)
  else order.push(...songs)
  return order
}

/** Where `song` is in `songs`: the very same entry, or else a copy of it (a heart makes one). */
export function positionOf(songs: Song[], song: Song | null | undefined): number {
  if (!song) return -1
  const same = songs.indexOf(song)
  return same >= 0 ? same : songs.findIndex((entry) => entry.id === song.id)
}
