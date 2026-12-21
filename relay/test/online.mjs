/**
 * Asks the messenger that is online whether it does its job: two connections
 * in a room of their own find each other, pass messages both ways, also after
 * the room has fallen asleep, and notice when one leaves.
 *
 *     node test/online.mjs [wss://address]
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const address = process.argv[2] ?? 'wss://kultr-messenger.evropiani.workers.dev'
const room = randomBytes(32).toString('base64url')
/** Rooms sleep after about ten quiet seconds. */
const QUIET = 20_000

async function join() {
  const socket = new WebSocket(`${address}/v1/room/${room}`)
  const heard = []
  let wake = () => {}
  socket.addEventListener('message', (event) => {
    heard.push(event.data === 'pong' ? 'pong' : JSON.parse(event.data))
    wake()
  })
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve)
    socket.addEventListener('error', () => reject(new Error(`couldn't connect to ${address}`)))
    setTimeout(() => reject(new Error(`${address} didn't answer`)), 15_000).unref()
  })
  const next = async (matches, what) => {
    const until = Date.now() + 10_000
    for (;;) {
      const at = heard.findIndex(matches)
      if (at >= 0) return heard.splice(at, 1)[0]
      const left = until - Date.now()
      assert.ok(left > 0, `${what} never came; heard ${JSON.stringify(heard)}`)
      await new Promise((resolve) => {
        wake = resolve
        setTimeout(resolve, left)
      })
    }
  }
  return { socket, next, say: (m) => socket.send(JSON.stringify({ m })) }
}

/** Both ways, with the time it took there and back. */
async function talk(a, b, word) {
  const started = Date.now()
  a.say(`${word} there`)
  await b.next((x) => x.m === `${word} there`, `"${word} there"`)
  b.say(`${word} back`)
  await a.next((x) => x.m === `${word} back`, `"${word} back"`)
  return Date.now() - started
}

const first = await join()
const me = await first.next((x) => x.you, 'the first greeting')
assert.deepEqual(me.peers, [])
const second = await join()
const you = await second.next((x) => x.you, 'the second greeting')
assert.deepEqual(you.peers, [me.you])
await first.next((x) => x.joined === you.you, 'the news of the second')
console.log('ok  two devices find each other')
console.log(`ok  messages go both ways (${await talk(first, second, 'awake')} ms there and back)`)
await new Promise((resolve) => setTimeout(resolve, QUIET))
console.log(`ok  also after ${QUIET / 1000} quiet seconds (${await talk(first, second, 'asleep')} ms)`)
first.socket.send('ping')
await first.next((x) => x === 'pong', 'a pong')
second.socket.close(1000)
await first.next((x) => x.left === you.you, 'the news that the second left')
console.log('ok  and it is noticed when one leaves')
first.socket.close(1000)
process.exit(0)
