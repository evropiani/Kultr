import { pickLine, startLines } from '@/lib/startLines'
import { hasGerman } from '@/i18n'

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else { failures++; console.log(`  FAIL  ${name} ${detail}`) }
}

console.log('\n== The lines on the start screen ==')
const lines = startLines()
assert('there are twenty', lines.length === 20, `-> ${lines.length}`)
assert('no two are the same', new Set(lines).size === lines.length)
assert('each has German', lines.every(hasGerman))

console.log('\n== Another one each time ==')
const count = lines.length
const draws = Array.from({ length: 200 }, (_, i) => i / 200)
let repeats = 0
let outside = 0
let reachable = true
for (let last = 0; last < count; last++) {
  const seen = new Set<number>()
  for (const draw of draws) {
    const pick = pickLine(count, last, () => draw)
    if (pick === last) repeats++
    if (!(pick >= 0 && pick < count)) outside++
    seen.add(pick)
  }
  if (seen.size !== count - 1) reachable = false
}
assert('never the one before', repeats === 0)
assert('always one there is', outside === 0)
assert('every other one can come', reachable)
assert('the first start can show any', new Set(draws.map((draw) => pickLine(count, null, () => draw))).size === count)
for (const broken of [NaN, -1, count, 2.5]) {
  assert(`a broken memory (${broken}) is no trouble`, lines[pickLine(count, broken, () => 0.999)] !== undefined)
}

if (failures) process.exit(1)
