// Turns the volume of this computer up and down through volume.cjs and looks
// whether it moved. For GitHub's machines, which have a sound card made of
// nothing for this:
//
//   node check-volume.cjs
const assert = require('node:assert/strict')
const { systemVolume } = require('./volume.cjs')

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const heard = []
const volume = systemVolume((now) => heard.push(now))

async function main() {
  await volume.start()
  for (let i = 0; i < 50 && !heard.length; i++) await wait(100)
  console.log(`It is ${heard[0]}.`)
  assert.equal(typeof heard[0], 'number', 'there is no volume to set')
  for (const wanted of [37, 80, 0, 25]) {
    const now = await volume.set(wanted)
    console.log(`Asked for ${wanted}, it is ${now}.`)
    assert.ok(now !== null && Math.abs(now - wanted) <= 1)
  }
  await wait(700)
  assert.ok(Math.abs(heard.at(-1) - 25) <= 1, `last heard of ${heard.at(-1)}`)
  // Somebody else at the volume keys: another one of these.
  const other = systemVolume(() => {})
  await other.start()
  await wait(700)
  await other.set(60)
  await wait(3_000)
  other.stop()
  console.log(`Another program made it 60, and Kultr heard ${heard.at(-1)}.`)
  assert.ok(Math.abs(heard.at(-1) - 60) <= 1)
}

main()
  .then(() => console.log('The volume works.'))
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => volume.stop())
