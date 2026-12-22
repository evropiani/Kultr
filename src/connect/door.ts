/**
 * Who may ask to be let in, and how often. The door stands open to everyone
 * who knows the Navidrome account: they can ask as much as they like, but
 * must not get to choose the number that is shown.
 */

/** How long the group's answer to a question counts: the two clocks may be one step apart. */
const STEP_MS = 10 * 60_000
/** Different questions answered in that time. Every one is a try at a six-digit number. */
export const QUESTIONS = 30
/** Requests on the screen at once. */
export const WAITING = 5

export const stepAt = (now: number): number => Math.floor(now / STEP_MS)

export const timely = (step: number, now: number): boolean => Number.isInteger(step) && Math.abs(stepAt(now) - step) <= 1

export class Doorkeeper {
  private asked = new Map<string, number>()

  /** Whether the question `c` gets an answer. Asking the same again is free. */
  hears(c: string, now: number): boolean {
    for (const [old, at] of this.asked) if (now - at >= STEP_MS || at > now) this.asked.delete(old)
    if (this.asked.has(c)) return true
    if (this.asked.size >= QUESTIONS) return false
    this.asked.set(c, now)
    return true
  }
}
