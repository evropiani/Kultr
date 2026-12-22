import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createTestHarness } from 'wrangler'
import { BURST, MAX_MESSAGE, MAX_PEERS } from '../src/limits.js'

/** As in wrangler.jsonc. */
const CONNECTS = 20

// The messenger as it goes online, wrangler.jsonc and all, on this computer.
const server = createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url) }] })
let base

before(async () => {
  base = (await server.listen()).url.toString().replace(/^http/, 'ws')
})
after(() => server.close())

const room = (letter) => letter.repeat(43)

/** A connection that keeps what it hears, and can wait for something. Every room is another address's. */
async function join(name) {
  const socket = new WebSocket(`${base}v1/room/${name}`, { headers: { 'CF-Connecting-IP': `192.0.2.${name.charCodeAt(0)}` } })
  const heard = []
  const waiting = []
  const peer = { socket, heard, closed: null }
  socket.addEventListener('message', (event) => {
    heard.push(event.data === 'pong' ? 'pong' : JSON.parse(event.data))
    for (const check of [...waiting]) check()
  })
  const closed = new Promise((resolve) =>
    socket.addEventListener('close', (event) => {
      peer.closed = { code: event.code, reason: event.reason }
      resolve(peer.closed)
    }),
  )
  peer.whenClosed = () => closed
  peer.next = (matches, ms = 3000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`nothing like that came: ${JSON.stringify(heard).slice(0, 400)}`)), ms)
      const check = () => {
        const found = heard.find(matches)
        if (found === undefined) return
        clearTimeout(timer)
        waiting.splice(waiting.indexOf(check), 1)
        resolve(found)
      }
      waiting.push(check)
      check()
    })
  peer.say = (envelope) => socket.send(typeof envelope === 'string' ? envelope : JSON.stringify(envelope))
  const hello = await peer.next((message) => message.you)
  peer.id = hello.you
  peer.peers = hello.peers
  return peer
}

test('says what it is, and nothing else over HTTP', async () => {
  const home = await server.fetch('/')
  assert.equal(home.status, 200)
  assert.match(await home.text(), /Play on device/)
  assert.equal((await server.fetch('/v1/room/short')).status, 404)
  assert.equal((await server.fetch(`/v1/room/${room('a')}`)).status, 426)
})

test('passes messages to the others in the room, and only there', async () => {
  const phone = await join(room('b'))
  const computer = await join(room('b'))
  const stranger = await join(room('c'))
  assert.deepEqual(phone.peers, [])
  assert.deepEqual(computer.peers, [phone.id])
  await phone.next((message) => message.joined === computer.id)

  phone.say({ m: 'locked' })
  assert.deepEqual(await computer.next((message) => message.m === 'locked'), { from: phone.id, m: 'locked' })

  phone.say('ping')
  await phone.next((message) => message === 'pong')
  assert.ok(!phone.heard.some((message) => message.m), 'nothing comes back to the sender')
  assert.ok(!stranger.heard.some((message) => message.m || message.joined), 'nothing reaches another room')
})

test('can reach one device alone', async () => {
  const [a, b, c] = [await join(room('d')), await join(room('d')), await join(room('d'))]
  a.say({ to: b.id, m: 'for b' })
  a.say({ m: 'for all' })
  await b.next((message) => message.m === 'for b')
  await c.next((message) => message.m === 'for all')
  assert.ok(!c.heard.some((message) => message.m === 'for b'))
})

test('a device can not pretend to be another', async () => {
  const [a, b] = [await join(room('e')), await join(room('e'))]
  a.say({ from: b.id, m: 'who?' })
  assert.equal((await b.next((message) => message.m === 'who?')).from, a.id)
})

test('tells the others when a device leaves', async () => {
  const [a, b] = [await join(room('f')), await join(room('f'))]
  b.socket.close()
  await a.next((message) => message.left === b.id)
  const again = await join(room('f'))
  assert.deepEqual(again.peers, [a.id])
})

test('a whole queue fits, more than the limit does not', async () => {
  const [a, b] = [await join(room('g')), await join(room('g'))]
  a.say({ m: 'q'.repeat(300 * 1024) })
  assert.equal((await b.next((message) => message.m)).m.length, 300 * 1024)
  a.say({ m: 'q'.repeat(MAX_MESSAGE) })
  assert.equal((await a.whenClosed()).code, 1009)
  await b.next((message) => message.left === a.id)
})

test('nonsense and floods are cut off', async () => {
  const a = await join(room('h'))
  a.say('not json')
  assert.equal((await a.whenClosed()).code, 1007)

  const [b, c] = [await join(room('h')), await join(room('h'))]
  for (let i = 0; i < BURST * 2; i++) b.say({ m: String(i) })
  assert.equal((await b.whenClosed()).code, 1008)
  await c.next((message) => message.left === b.id)
  const passed = c.heard.filter((message) => message.m).length
  assert.ok(passed >= BURST && passed < BURST * 1.5, `${passed} passed`)
})

test('a full room lets the quietest device go', async () => {
  const peers = []
  for (let i = 0; i < MAX_PEERS; i++) peers.push(await join(room('i')))
  const extra = await join(room('i'))
  assert.equal(extra.peers.length, MAX_PEERS - 1)
  assert.ok(!extra.peers.includes(peers[0].id))
  for (const peer of peers.slice(1)) await peer.next((message) => message.left === peers[0].id)
})

// Last, because it uses up this address's connections for the minute.
test('too many connections from one address are turned away', async () => {
  let turnedAway = 0
  for (let i = 0; i < CONNECTS + 5; i++) {
    const socket = new WebSocket(`${base}v1/room/${room('j')}`)
    await new Promise((resolve) => {
      socket.onopen = resolve
      socket.onerror = () => {
        turnedAway++
        resolve()
      }
    })
    socket.close()
  }
  assert.ok(turnedAway >= 5, `${turnedAway} turned away`)
})
