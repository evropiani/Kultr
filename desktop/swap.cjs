// Putting an uploaded file in the place of the one on the server, over SFTP.
// On its own so that every way it can go wrong is tested (tests/swap.test.ts).

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The original steps aside, the new file takes its name, then the original
 * goes. SFTP can't do that in one step, so when anything fails on the way,
 * the files on the server are looked at (over a new connection if that one is
 * gone) and the swap is undone, or found to be done.
 *
 * Answers `{ state: 'done' }`; `{ state: 'unchanged', why }` when the original
 * is seen in its place; and `{ state: 'unsure', why }` when the server can't
 * be asked or the original can't be put back. Never "unchanged" on a guess:
 * the copy of the original Kultr keeps is deleted on it.
 *
 * `files.size` gives null only for a file that isn't there, and throws when it
 * can't tell. `bytes` is the size of the new file.
 */
async function swapInto(files, { target, upload, old, bytes }, pause = wait) {
  let why
  try {
    // A song being put back may be missing there: then nothing steps aside,
    // and what an earlier, broken-off swap left as "old" stays until the end.
    if ((await files.size(target)) !== null) {
      await files.remove(old).catch(() => {})
      await files.rename(target, old)
    }
    await files.rename(upload, target)
    await files.remove(old).catch(() => {})
    return { state: 'done' }
  } catch (err) {
    why = err
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) {
        await pause(attempt * 1500)
        await files.reconnect()
      }
      const state = await settle(files, { target, upload, old, bytes })
      if (state) return { state, why }
    } catch {
      // The server can't be asked right now: once more, over a new connection.
    }
  }
  return { state: 'unsure', why }
}

async function settle(files, { target, upload, old, bytes }) {
  let there = await files.size(target)
  const aside = await files.size(old)
  const waiting = await files.size(upload)
  // Every step went through, only the answer got lost.
  if (there === bytes && waiting === null) {
    await files.remove(old).catch(() => {})
    return 'done'
  }
  if (there === null && aside !== null) {
    await files.rename(old, target).catch(() => {})
    there = await files.size(target)
  } else if (there === null && waiting !== null) {
    // Nothing was there before (a song being put back): finish the job.
    await files.rename(upload, target)
    return 'done'
  }
  if (there === null) return null
  if (waiting !== null) await files.remove(upload).catch(() => {})
  return 'unchanged'
}

module.exports = { swapInto }
