/** How long a play the server keeps refusing is tried again. */
const KEEP_TRYING_MS = 14 * 24 * 60 * 60 * 1000

/**
 * Whether a play that could not be sent is worth keeping. Unreachable, or
 * refused for a reason that passes (the server busy, the password just
 * changed): yes, for two weeks. A song the server doesn't have any more: no.
 */
export function keepPlay(playedAt: number, err: unknown, now = Date.now()): boolean {
  const { name, code } = (err ?? {}) as { name?: string; code?: number }
  if (name === 'NetworkError') return true
  if (name === 'SubsonicApiError' && code === 70) return false
  return now - playedAt < KEEP_TRYING_MS
}
