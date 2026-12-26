/**
 * Konnekt: the locks, against values Kultr for iOS and Android have to
 * arrive at too (tests/connect-vectors.json is copied into both), and what
 * the devices say to each other.
 */
import { createECDH, createHash } from 'node:crypto'
import vectors from './connect-vectors.json'
import {
  addressOfCode,
  addressOfLoginCode,
  boxFor,
  checkAnswer,
  checkNumber,
  CODE_ALPHABET,
  commitment,
  doorOfCode,
  fromBase64url,
  Lock,
  loginSecret,
  newCode,
  newKeyPair,
  openBox,
  openLogin,
  readCode,
  roomOf,
  sealLogin,
  showCode,
  showNumber,
  toBase64url,
  visitSecret,
  type Bytes,
  type KeyPair,
} from '@/connect/crypto'
import { Doorkeeper, QUESTIONS, stepAt, timely } from '@/connect/door'
import { findSongs, isVisiting, placeOf, readLogin, readMessage, refOf, songOf, visitingSong, visitRefOf, windowOf, wireId, WINDOW, type SongRef } from '@/connect/protocol'
import type { Song } from '@/api/types'

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else { failures++; console.log(`  FAIL  ${name} ${detail}`) }
}

/** The bytes the vectors are made from: nothing secret, just the same everywhere. */
const seed = (name: string): Bytes => new Uint8Array(createHash('sha256').update(`kultr test ${name}`).digest())

async function keyPair(name: string): Promise<KeyPair> {
  const curve = createECDH('prime256v1')
  curve.setPrivateKey(seed(name))
  const pub = new Uint8Array(curve.getPublicKey())
  const part = (from: number) => toBase64url(pub.slice(from, from + 32))
  const jwk = { kty: 'EC', crv: 'P-256', d: toBase64url(seed(name)), x: part(1), y: part(33) }
  return { pub: toBase64url(pub), key: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) }
}

async function main() {
  console.log('\n== The locks, as on iOS and Android ==')
  const secret = seed('group')
  assert('the room comes from the secret', (await roomOf(secret)) === vectors.room, `-> ${await roomOf(secret)}`)
  const group = await Lock.group(secret)
  const sealed = await group.seal(vectors.message, seed('nonce').slice(0, 12))
  assert('a message is locked the same', sealed === vectors.sealed, `-> ${sealed}`)
  assert('and opens again', JSON.stringify(await group.open(vectors.sealed)) === JSON.stringify(vectors.message))
  const link = await Lock.link(vectors.room, seed('link'))
  assert('so is one from the door', (await link.seal(vectors.message, seed('nonce').slice(0, 12))) === vectors.linkSealed)
  assert('the two locks don’t open each other', (await group.open(vectors.linkSealed)) === null && (await link.open(vectors.sealed)) === null)
  assert('a changed message doesn’t open', (await group.open(sealed.slice(0, -2) + (sealed.endsWith('AA') ? 'BB' : 'AA'))) === null)
  const other = await Lock.group(seed('other'))
  assert('another group can’t read it', (await other.open(vectors.sealed)) === null)

  const asker = await keyPair('asker')
  assert('the public key', asker.pub === vectors.askerPub, `-> ${asker.pub}`)
  const r = seed('r').slice(0, 16)
  const c = await commitment(asker.pub, r)
  assert('the question', c === vectors.question && toBase64url(r) === vectors.r, `-> ${c} ${toBase64url(r)}`)
  const answer = await checkAnswer(secret, c, vectors.step)
  assert('the group’s answer to it', toBase64url(answer) === vectors.answer, `-> ${toBase64url(answer)}`)
  const number = await checkNumber(c, r, answer)
  assert('the number on both screens', number === vectors.number, `-> ${number}`)
  assert('is easy to read', showNumber('012345') === '012 345')
  assert('another time or group, another answer', toBase64url(await checkAnswer(secret, c, vectors.step + 1)) !== vectors.answer && toBase64url(await checkAnswer(seed('other'), c, vectors.step)) !== vectors.answer)
  const opened = await openBox('device-1', asker, vectors.giverPub, vectors.box).catch(() => null)
  assert('a box made elsewhere opens', JSON.stringify(opened) === JSON.stringify(vectors.boxed), `-> ${JSON.stringify(opened)}`)
  assert('but not for another device', (await openBox('device-2', asker, vectors.giverPub, vectors.box).catch(() => null)) === null)
  const me = await newKeyPair()
  const box = await boxFor('a', me.pub, { s: 'x', p: 'y' })
  assert('and one made here', JSON.stringify(await openBox('a', me, box.pub, box.box)) === '{"s":"x","p":"y"}')

  const code = await doorOfCode(vectors.code)
  assert('a code opens the same door', code.room === vectors.codeRoom && toBase64url(code.linkKey) === vectors.codeLinkKey, `-> ${code.room} ${toBase64url(code.linkKey)}`)
  const fresh = newCode()
  assert('codes read back however they are typed', readCode(` ${showCode(fresh).toLowerCase()} `)?.code === fresh && readCode('K7QM-2XPD-9FT') === null && readCode('K7QM-2XPD-9FT0') === null)
  const visitCode = newCode('visit')
  assert('how long a code is says what it is for', readCode(fresh)?.kind === 'link' && readCode(showCode(visitCode))?.kind === 'visit')
  assert('a QR code reads as its code', readCode(addressOfCode(visitCode))?.code === visitCode && readCode(`kultr://konnekt/${visitCode}`)?.code === visitCode && readCode('https://evropiani.com/') === null)
  const door = await doorOfCode(vectors.visitCode, 'visit')
  assert('a visit’s code opens the same door', door.room === vectors.visitRoom && toBase64url(door.linkKey) === vectors.visitLinkKey, `-> ${door.room} ${toBase64url(door.linkKey)}`)
  const host = await keyPair('host')
  const secrets = await Promise.all([visitSecret(asker, host.pub, asker.pub, host.pub, door.linkKey), visitSecret(host, asker.pub, asker.pub, host.pub, door.linkKey)])
  assert('and both ends work out the same secret', secrets.every((one) => toBase64url(one) === vectors.visitSecret) && host.pub === vectors.hostPub, `-> ${host.pub} ${secrets.map(toBase64url).join(' ')}`)

  const loginCode = newCode('login')
  assert('a code that signs in is ten letters', loginCode.length === 10 && readCode(showCode(loginCode).toLowerCase())?.kind === 'login' && showCode('ABCDE23456') === 'ABCDE-23456')
  assert('and its QR code reads as the code', readCode(addressOfLoginCode(loginCode))?.code === loginCode)
  const loginDoor = await doorOfCode(vectors.loginCode, 'login')
  assert('it opens the same door', loginDoor.room === vectors.loginRoom && toBase64url(loginDoor.linkKey) === vectors.loginLinkKey, `-> ${loginDoor.room} ${toBase64url(loginDoor.linkKey)}`)
  const logins = await Promise.all([loginSecret(asker, host.pub, asker.pub, host.pub, loginDoor.linkKey), loginSecret(host, asker.pub, asker.pub, host.pub, loginDoor.linkKey)])
  assert('both ends work out the same secret for the login', logins.every((one) => toBase64url(one) === vectors.loginSecret), `-> ${logins.map(toBase64url).join(' ')}`)
  const loginBox = await sealLogin(logins[0], loginDoor.room, vectors.login, seed('nonce').slice(0, 12))
  assert('the login is locked the same', loginBox === vectors.loginBox, `-> ${loginBox}`)
  assert('and opens on the other end only', JSON.stringify(readLogin(await openLogin(logins[1], loginDoor.room, vectors.loginBox))) === JSON.stringify(vectors.login) && (await openLogin(seed('other'), loginDoor.room, vectors.loginBox)) === null && (await openLogin(logins[1], door.room, vectors.loginBox)) === null)
  assert('a login needs an address and a name', readLogin({ url: 'javascript:1', user: 'a', pass: 'b' }) === null && readLogin({ url: 'https://x', user: '', pass: 'b' }) === null && readLogin({ url: 'https://x', user: 'a' }) === null && readLogin({ url: 'https://x', user: 'a', pass: '', auth: 'odd' })?.auth === 'token')
  assert('from letters that can’t be mixed up', CODE_ALPHABET.length === 32 && !/[01IO]/.test(CODE_ALPHABET))
  const bytes = seed('any')
  assert('base64url goes both ways', toBase64url(fromBase64url(toBase64url(bytes))) === toBase64url(bytes))

  console.log('\n== At the door ==')
  const keeper = new Doorkeeper()
  const start = 1_800_000_000_000
  const many = Array.from({ length: QUESTIONS + 5 }, (_, i) => keeper.hears(`q${i}`, start + i))
  assert('only so many questions are answered', many.filter(Boolean).length === QUESTIONS)
  assert('the same one again is no new one', keeper.hears('q3', start + 100))
  assert('later there is room again', keeper.hears('new', start + 11 * 60_000))
  assert('an answer counts for a while', timely(stepAt(start), start) && timely(stepAt(start), start + 10 * 60_000) && !timely(stepAt(start), start + 21 * 60_000) && !timely(Number.NaN, start))

  console.log('\n== Songs on the other device ==')
  const song = (id: string, title: string, artist: string, more: Partial<Song> = {}): Song => ({ id, title, artist, ...more })
  const library = [
    song('1', 'Clair de Lune', 'Debussy', { album: 'Suite', duration: 300 }),
    song('2', 'Hurt', 'Johnny Cash', { album: 'American IV', duration: 218 }),
    song('3', 'Hurt', 'Johnny Cash', { album: 'The Legend', duration: 216 }),
  ]
  const byId = new Map(library.map((entry) => [entry.id, entry]))
  const find = async (refs: SongRef[], same: boolean) => (await findSongs(refs, same, byId, async () => library)).map((found) => found?.id ?? null).join()
  assert('one account: by id, also a new song', (await find([{ id: '2', t: 'x' }, { id: '9', t: 'New' }], true)) === '2,9')
  assert('other libraries: by title and artist', (await find([{ id: '77', t: 'clair  de lune', a: 'DEBUSSY' }], false)) === '1')
  assert('the same album counts first', (await find([{ id: '78', t: 'Hurt', a: 'Johnny Cash', al: 'The Legend', d: 218 }], false)) === '3')
  assert('then the closest length', (await find([{ id: '78', t: 'Hurt', a: 'Johnny Cash', al: 'Best of', d: 217.6 }], false)) === '2')
  assert('the same id with another title is another song', (await find([{ id: '2', t: 'Clair de Lune', a: 'Debussy' }], false)) === '1')
  assert('and what isn’t there is left out', (await find([{ id: '2', t: 'Something', a: 'Else' }], false)) === '')
  assert('radio plays anywhere', (await find([{ id: 'r', t: 'FM4', st: 'https://example.org/fm4' }], false)) === 'r')
  const full = song('5', 'T', 'A', { album: 'B', duration: 12.5, coverArt: 'c', albumId: 'al', artistId: 'ar', suffix: 'flac', kultrKarousel: true })
  assert('a song keeps its details on the way', JSON.stringify(songOf(refOf(full))) === JSON.stringify(songOf({ id: '5', t: 'T', a: 'A', al: 'B', d: 12.5, c: 'c', ai: 'al', ri: 'ar', sf: 'flac', k: true })))

  console.log('\n== Songs on a visit ==')
  const lent = visitRefOf(full, 'V')
  assert('leave their cover and artist at home', lent.c === undefined && lent.ri === undefined && lent.ai === 'al' && lent.v === undefined)
  const address = 'share/s/aa.bb.cc'
  const guest = visitingSong({ ...lent, u: 'aa.bb.cc' }, 'V', 'https://music.example/nd/share/s/')
  assert('get an id of their own there', isVisiting(guest.id) && guest.id !== '5' && wireId(guest, 'V') === '5' && wireId(guest, 'W') === guest.id && wireId(full, 'V') === '5')
  assert('and an address', guest.kultrVisit?.link === `https://music.example/nd/${address}` && guest.kultrVisit.album === 'al' && !guest.coverArt)
  assert('but no other address than a shared song’s', ['https://music.example/admin', 'javascript:1', `ftp://x/${address}`, `https://x/${address}?a=b`].every((u) => visitingSong({ ...lent, u }, 'V').kultrVisit?.link === undefined))
  const back = visitRefOf(guest, 'V')
  assert('and go back as what they are', back.id === '5' && back.v === true && visitRefOf(guest, 'W').v === undefined)
  assert('nobody takes one for a song of this library', (await find([refOf(guest)], true)) === '')
  assert('Apple Lossless says so', visitRefOf(song('6', 'T', 'A', { suffix: 'm4a', bitRate: 900 }), 'V').sf === 'alac' && visitRefOf(song('6', 'T', 'A', { suffix: 'm4a', bitRate: 256 }), 'V').sf === 'm4a')

  console.log('\n== Long queues and orders ==')
  assert('a short queue travels whole', JSON.stringify(windowOf(20, 3)) === '{"from":0,"to":20}')
  const middle = windowOf(3000, 1500)
  assert('a long one around the track', middle.from === 1450 && middle.to === 1450 + WINDOW)
  assert('up to its ends', windowOf(3000, 2999).to === 3000 && windowOf(3000, 2).from === 0)
  const queue = ['a', 'b', 'c', 'b'].map((id) => ({ id }))
  assert('an order finds its song after the queue moved', placeOf(queue, 1, 'b') === 1 && placeOf(queue, 2, 'b') >= 1 && placeOf(queue, 0, 'c') === 2 && placeOf(queue, 0, 'z') === -1)
  const base = { s: 'x', n: 1 }
  assert('a message is checked before it counts', readMessage({ ...base, k: 'cmd', to: 'y', c: 1, do: 'seek', pos: 5 }) !== null)
  for (const bad of [null, 'x', { k: 'state' }, { ...base, k: 'cmd', to: 'y', c: 1, do: 'seek' }, { ...base, k: 'queue', from: 0, total: 1, i: 0, songs: [{ id: 1 }] }, { ...base, k: 'later' }]) {
    assert('  and this is none', readMessage(bad) === null, JSON.stringify(bad))
  }

  const at = { ...base, id: 'i', name: 'n', os: 'web' }
  const key = 'A'.repeat(43)
  const steps = [
    { ...at, k: 'ask', pub: 'old' },
    { ...at, k: 'ask', q: key },
    { ...at, k: 'ask', q: key, pub: 'p', r: 'B'.repeat(22), t: 5 },
    { ...base, k: 'check', to: 'i', q: key, a: key, t: 5 },
  ]
  const pub = 'B'.repeat(87)
  const visit = [{ ...at, k: 'knock', pub }, { ...at, k: 'welcome', to: pub, pub }, { ...base, k: 'bye' }, { ...base, k: 'nap' }, { ...base, k: 'art', id: '1' }, { ...base, k: 'pic', id: '1' }, { ...base, k: 'rtc', to: 'x', c: 1, o: 'sdp' }, { ...base, k: 'cmd', to: 'y', c: 1, do: 'give' }]
  const passing = [{ ...at, k: 'login', to: pub, box: 'x' }, { ...at, k: 'login', to: pub }, { ...at, k: 'used', to: pub, ok: true }]
  assert('and when a login is passed on', passing.every((step) => readMessage(step) !== null) && readMessage({ ...at, k: 'used', to: pub }) === null)
  assert('what is said on a visit', visit.every((step) => readMessage(step) !== null))
  assert('the steps of being let in', steps.every((step) => readMessage(step) !== null))
  const wrong = [{ ...at, k: 'ask' }, { ...at, k: 'ask', q: 'short' }, { ...at, k: 'ask', q: key, pub: 'p' }, { ...base, k: 'check', to: 'i', q: key, a: 'x', t: 5 }, { ...base, k: 'allow', to: 'i', pub: 'p', box: 'b' }]
  assert('and what isn’t one', wrong.every((step) => readMessage(step) === null))

  if (failures) {
    console.error(`\n${failures} failed.`)
    process.exit(1)
  }
}

void main()
