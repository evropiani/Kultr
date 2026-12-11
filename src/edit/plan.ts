/**
 * What to keep of a song: everything from `start` to `end`, less the
 * sections that are cut out. Times are milliseconds of the original file.
 * A port of Kultr for iOS's EditPlan; every change returns a new plan.
 */

export interface Cut {
  id: string
  from: number
  to: number
}

export interface EditPlan {
  durationMs: number
  start: number
  end: number
  cuts: Cut[]
}

/** A kept or cut stretch: from `from` up to, not including, `to`. */
export type Span = [from: number, to: number]

/** The shortest song an edit may leave, and the shortest section worth cutting. */
export const MINIMUM_RESULT_MS = 1_000
export const MINIMUM_CUT_MS = 100

let counter = 0
const newId = () => `cut${Date.now().toString(36)}${(counter++).toString(36)}`

export function newPlan(durationMs: number): EditPlan {
  const duration = Math.max(0, Math.round(durationMs))
  return { durationMs: duration, start: 0, end: duration, cuts: [] }
}

/** The cut sections, sorted and joined where they touch. */
export function mergedCuts(plan: EditPlan): Span[] {
  const sorted = plan.cuts
    .map((cut): Span => [Math.min(cut.from, cut.to), Math.max(cut.from, cut.to)])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0])
  const merged: Span[] = []
  for (const range of sorted) {
    const last = merged[merged.length - 1]
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }
  return merged
}

/** The pieces that stay, in order, without overlaps. */
export function kept(plan: EditPlan): Span[] {
  const lower = Math.max(0, Math.min(plan.start, plan.durationMs))
  const upper = Math.max(lower, Math.min(plan.end, plan.durationMs))
  const pieces: Span[] = []
  let cursor = lower
  for (const [from, to] of mergedCuts(plan)) {
    if (to <= cursor || from >= upper) continue
    if (from > cursor) pieces.push([cursor, from])
    cursor = Math.max(cursor, to)
  }
  if (cursor < upper) pieces.push([cursor, upper])
  return pieces.filter(([from, to]) => to > from)
}

/** Whether the sound changes at all (otherwise only the tags are written). */
export function changesAudio(plan: EditPlan): boolean {
  const pieces = kept(plan)
  return !(pieces.length === 1 && pieces[0][0] === 0 && pieces[0][1] === plan.durationMs)
}

/** How long the edited song is. */
export const resultMs = (plan: EditPlan): number => kept(plan).reduce((sum, [from, to]) => sum + (to - from), 0)

export const isValid = (plan: EditPlan): boolean => resultMs(plan) >= MINIMUM_RESULT_MS

/** Whether the moment `ms` of the original is left out. */
export const isRemoved = (plan: EditPlan, ms: number): boolean => !kept(plan).some(([from, to]) => ms >= from && ms < to)

/** Where playback of the edit goes from `ms`: `ms` itself if it is kept, else the start of the next kept piece (null at the end). */
export function playable(plan: EditPlan, ms: number): number | null {
  for (const [from, to] of kept(plan)) {
    if (ms >= from && ms < to) return ms
    if (from > ms) return from
  }
  return null
}

/** Where `ms` of the original lands in the edited song. */
export function resultPosition(plan: EditPlan, ms: number): number {
  let position = 0
  for (const [from, to] of kept(plan)) {
    if (ms >= to) {
      position += to - from
    } else {
      if (ms > from) position += ms - from
      break
    }
  }
  return position
}

// ---------------------------------------------------------------- changes --

export function setStart(plan: EditPlan, ms: number): EditPlan {
  const start = Math.max(0, Math.min(Math.max(0, Math.round(ms)), plan.end - MINIMUM_RESULT_MS))
  return { ...plan, start }
}

export function setEnd(plan: EditPlan, ms: number): EditPlan {
  const end = Math.min(plan.durationMs, Math.max(Math.min(plan.durationMs, Math.round(ms)), plan.start + MINIMUM_RESULT_MS))
  return { ...plan, end }
}

/** A new cut around `center`, about `length` long, kept inside the song. */
export function addCut(plan: EditPlan, center: number, length: number): [EditPlan, string] {
  const half = Math.round(Math.max(MINIMUM_CUT_MS, length) / 2)
  let from = Math.max(plan.start, Math.round(center) - half)
  let to = Math.min(plan.end, from + 2 * half)
  from = Math.max(plan.start, to - 2 * half)
  if (to - from < MINIMUM_CUT_MS) to = Math.min(plan.durationMs, from + MINIMUM_CUT_MS)
  const cut: Cut = { id: newId(), from, to }
  return [{ ...plan, cuts: [...plan.cuts, cut] }, cut.id]
}

export function moveCut(plan: EditPlan, id: string, edge: { from?: number; to?: number }): EditPlan {
  return {
    ...plan,
    cuts: plan.cuts.map((cut) => {
      if (cut.id !== id) return cut
      const next = { ...cut }
      if (edge.from !== undefined) next.from = Math.min(Math.max(0, Math.round(edge.from)), next.to - MINIMUM_CUT_MS)
      if (edge.to !== undefined) next.to = Math.max(Math.min(plan.durationMs, Math.round(edge.to)), next.from + MINIMUM_CUT_MS)
      return next
    }),
  }
}

export const removeCut = (plan: EditPlan, id: string): EditPlan => ({ ...plan, cuts: plan.cuts.filter((cut) => cut.id !== id) })

export const resetPlan = (plan: EditPlan): EditPlan => newPlan(plan.durationMs)
