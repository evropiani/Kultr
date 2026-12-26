/**
 * The computer's own volume, 0 to 100, which only the desktop app can get at
 * (desktop/volume.cjs). Null in a browser, and where the system doesn't let
 * Kultr: then another device changes the volume of Kultr itself.
 */

interface VolumeBridge {
  /** Starts or stops following it. */
  watch(on: boolean): void
  /** Sets it; what it is now, or null when it couldn't be set. */
  set(volume: number): Promise<number | null>
  onChange(listener: (volume: number | null) => void): void
}

const bridge = (): VolumeBridge | null => (window as unknown as { kultrDesktop?: { volume?: VolumeBridge } }).kultrDesktop?.volume ?? null

let current: number | null = null
let listening = false
let changed: () => void = () => {}

export const systemVolume = (): number | null => current

/** Tells `listener` whenever the volume is another, whoever changed it. */
export function onSystemVolume(listener: () => void): void {
  changed = listener
}

export function watchSystemVolume(on: boolean): void {
  const desktop = bridge()
  if (!desktop) return
  if (!listening) {
    listening = true
    desktop.onChange((volume) => {
      if (volume === current) return
      current = volume
      changed()
    })
  }
  if (!on) current = null
  desktop.watch(on)
}

/** False when there is nothing to set, and Kultr's own volume has to do. */
export async function setSystemVolume(volume: number): Promise<boolean> {
  const desktop = bridge()
  if (!desktop || current === null) return false
  const now = await desktop.set(volume).catch(() => null)
  if (now === null) return false
  current = now
  return true
}
