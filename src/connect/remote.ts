import type { Song } from '@/api/types'
import type { ShuffleMode } from '@/store/player'

/**
 * The player on another device, while this one is its remote control. The
 * player store hands its buttons over to it (see src/store/player.ts), and
 * shows what it reports. Kept apart from both, so neither needs the other.
 */
export interface RemotePlayer {
  /** Where that device is in its track, in seconds. */
  time(): number
  toggle(): void
  next(): void
  previous(): void
  seek(seconds: number): void
  /** 0 to 1. */
  volume(): number
  setVolume(volume: number): void
  cycleShuffle(): ShuffleMode
  cycleRepeat(): void
  mix(): void
  jumpTo(index: number): void
  removeAt(index: number): void
  move(from: number, to: number): void
  clear(): void
  start(songs: Song[], index: number, source: string): void
  add(songs: Song[], position: 'next' | 'end'): void
}

export const remote: { player: RemotePlayer | null } = { player: null }
