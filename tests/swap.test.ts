import { swapInto } from '../desktop/swap.cjs'

// Replacing a song's file on the server (desktop editor), with the connection
// dropping at every step, before and after the step went through.

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else {
    failures++
    console.log(`  FAIL  ${name} ${detail}`)
  }
}

const paths = { target: '/m/song.mp3', upload: '/m/.song.mp3.kultr-upload', old: '/m/.song.mp3.kultr-old', bytes: 5 }
const gone = { code: 2 }

/** A server whose connection drops at call `dropAt`, for `downFor` tries to get back in. */
function server(files: Record<string, string>, dropAt = Infinity, applied = false, downFor = 0, failing: string[] = []) {
  let calls = 0
  let up = true
  let down = downFor
  const run = <T,>(work: () => T) =>
    async (): Promise<T> => {
      if (!up) throw new Error('not connected')
      const drop = ++calls === dropAt
      if (drop) {
        up = false
        if (applied) work()
        throw new Error('dropped')
      }
      return work()
    }
  const size = (p: string) => run(() => (p in files ? files[p].length : null))()
  const rename = (from: string, to: string) =>
    run(() => {
      if (failing.includes('rename') && to === paths.target && from === paths.upload) throw new Error('permission denied')
      if (!(from in files) || to in files) throw gone
      files[to] = files[from]
      delete files[from]
    })()
  const remove = (p: string) =>
    run(() => {
      if (!(p in files)) throw gone
      delete files[p]
    })()
  const reconnect = async () => {
    if (down-- > 0) throw new Error('unreachable')
    up = true
  }
  return { api: { size, rename, remove, reconnect }, files, calls: () => calls }
}

const now = async () => {}
const fresh = () => ({ [paths.target]: 'ORIGINAL', [paths.upload]: 'fresh' })

async function main() {
  const plain = server(fresh())
  assert('a plain swap', (await swapInto(plain.api, paths, now)).state === 'done')
  assert('leaves only the new file', JSON.stringify(plain.files) === JSON.stringify({ [paths.target]: 'fresh' }))

  const steps = plain.calls()
  let honest = true
  let kept = true
  for (const applied of [false, true]) {
    for (let step = 1; step <= steps; step++) {
      const one = server(fresh(), step, applied)
      const { state } = await swapInto(one.api, paths, now)
      const target = one.files[paths.target]
      if (state === 'unsure') honest = false
      if (state === 'done' && target !== 'fresh') honest = false
      if (state === 'unchanged' && target !== 'ORIGINAL') honest = false
      if (one.files[paths.upload]) kept = false
    }
  }
  assert('dropping at any step ends done or undone, and says which', honest)
  assert('and leaves no half upload', kept)

  let careful = true
  for (const applied of [false, true]) {
    for (let step = 1; step <= steps; step++) {
      const one = server(fresh(), step, applied, 99)
      const { state } = await swapInto(one.api, paths, now)
      // Removing leftovers may fail quietly; the swap itself may not.
      if (state === 'unchanged') careful = false
      if (state === 'done' && one.files[paths.target] !== 'fresh') careful = false
    }
  }
  assert('a server that stays away is never called unchanged', careful)

  const refused = server(fresh(), Infinity, false, 0, ['rename'])
  assert('a refused rename is undone', (await swapInto(refused.api, paths, now)).state === 'unchanged' && refused.files[paths.target] === 'ORIGINAL')

  const missing = server({ [paths.old]: 'ORIGINAL', [paths.upload]: 'fresh' })
  assert('a missing song can be put back', (await swapInto(missing.api, paths, now)).state === 'done' && missing.files[paths.target] === 'fresh')

  if (failures) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll swap assertions passed.')
}

void main()
