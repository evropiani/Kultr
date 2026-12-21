/**
 * Play on device: the locks, against values Kultr for iOS and Android have to
 * arrive at too (tests/connect-vectors.json is copied into both), and what
 * the devices say to each other.
 */
import { createECDH, createHash } from 'node:crypto'
import vectors from './connect-vectors.json'
import {
  boxFor,
  checkNumber,
  CODE_ALPHABET,
  fromBase64url,
  linkOfCode,
  Lock,
  newCode,
  newKeyPair,
  openBox,
  readCode,
  roomOf,
  showCode,
  toBase64url,
  type Bytes,
  type KeyPair,
} from '@/connect/crypto'
import { findSongs, placeOf, readMessage, refOf, songOf, windowOf, WINDOW, type SongRef } from '@/connect/protocol'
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
  assert('the number on both screens', (await checkNumber(asker.pub)) === vectors.number, `-> ${await checkNumber(asker.pub)}`)
  const opened = await openBox('device-1', asker, vectors.giverPub, vectors.box).catch(() => null)
  assert('a box made elsewhere opens', JSON.stringify(opened) === JSON.stringify(vectors.boxed), `-> ${JSON.stringify(opened)}`)
  assert('but not for another device', (await openBox('device-2', asker, vectors.giverPub, vectors.box).catch(() => null)) === null)
  const me = await newKeyPair()
  const box = await boxFor('a', me.pub, { s: 'x', p: 'y' })
  assert('and one made here', JSON.stringify(await openBox('a', me, box.pub, box.box)) === '{"s":"x","p":"y"}')

  const code = await linkOfCode(vectors.code)
  assert('a code opens the same door', code.room === vectors.codeRoom && toBase64url(code.linkKey) === vectors.codeLinkKey, `-> ${code.room} ${toBase64url(code.linkKey)}`)
  const fresh = newCode()
  assert('codes read back however they are typed', readCode(` ${showCode(fresh).toLowerCase()} `) === fresh && readCode('K7QM-2XPD-9FT') === null && readCode('K7QM-2XPD-9FT0') === null)
  assert('from letters that can’t be mixed up', CODE_ALPHABET.length === 32 && !/[01IO]/.test(CODE_ALPHABET))
  const bytes = seed('any')
  assert('base64url goes both ways', toBase64url(fromBase64url(toBase64url(bytes))) === toBase64url(bytes))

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

  if (failures) {
    console.error(`\n${failures} failed.`)
    process.exit(1)
  }
}

void main()
