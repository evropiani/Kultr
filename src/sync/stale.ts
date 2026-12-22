import type { Album } from '@/api/types'

/**
 * Whether an album's songs have to be read: it is new, the server has it
 * differently now, or its songs never (all) arrived the last time, so what is
 * stored for it isn't what was read (`kultrSongs`).
 */
export function needsReading(album: Album, previous: Album | undefined, stored: number): boolean {
  if (!previous) return true
  if ((previous.songCount ?? -1) !== (album.songCount ?? -1)) return true
  if ((previous.changed ?? '') !== (album.changed ?? '')) return true
  if ((previous.duration ?? -1) !== (album.duration ?? -1)) return true
  // Played since the last look — here or on another device. Re-reading
  // the tracks is what brings their play counts and last-played times
  // across, which is what "Jump back in" and "Played the most" use.
  if ((previous.playCount ?? 0) !== (album.playCount ?? 0)) return true
  if ((previous.played ?? '') !== (album.played ?? '')) return true
  return stored !== (previous.kultrSongs ?? album.songCount ?? stored)
}
