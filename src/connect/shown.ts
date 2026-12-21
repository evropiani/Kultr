import { useSettings } from '@/store/settings'
import { useDevices } from './center'

/** The volume the slider shows, 0 to 1: this device's, or that of the one it controls (null when that one can't change it). */
export function useVolumeShown(): number | null {
  const own = useSettings((state) => (state.muted ? 0 : state.volume))
  const controlling = useDevices((state) => state.controlling !== null)
  const theirs = useDevices((state) => state.volume)
  return controlling ? (theirs === null ? null : theirs / 100) : own
}

export function volumeShown(): number {
  const { controlling, volume } = useDevices.getState()
  if (controlling) return (volume ?? 0) / 100
  const settings = useSettings.getState()
  return settings.volume
}

/** Whether Karousel is on, here or on the device being controlled. */
export function useKarouselShown(): boolean {
  const own = useSettings((state) => state.injektAutoQueue)
  const controlling = useDevices((state) => state.controlling !== null)
  const theirs = useDevices((state) => state.karousel)
  return controlling ? theirs : own
}
