import { create } from 'zustand'
import { prefersReducedMotion } from '@/lib/motion'

/** How long the start screen takes to fade away. The stylesheet has the same number. */
export const START_FADE_MS = 1000

interface StartState {
  /** `open` until the button is pressed, `leaving` while it fades, then `gone` until Kultr starts again. */
  screen: 'open' | 'leaving' | 'gone'
  leave: () => void
}

export const useStart = create<StartState>((set, get) => ({
  screen: 'open',
  leave() {
    if (get().screen !== 'open') return
    if (prefersReducedMotion()) {
      set({ screen: 'gone' })
      return
    }
    set({ screen: 'leaving' })
    window.setTimeout(() => set({ screen: 'gone' }), START_FADE_MS)
  },
}))
