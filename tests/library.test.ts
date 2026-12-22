import { findStrays, newerCopies } from '../src/lib/strays'
import type { Album, Song } from '@/api/types'
import { playlistIndex } from '@/lib/playlistIndex'
import { missingTracks } from '@/local/scan'
import { needsReading } from '@/sync/stale'
import { addToUnshuffled, nextIndex, sessionWindow } from '@/lib/queue'
import { keepPlay } from '@/lib/playRetry'
import { savedProfiles } from '@/lib/profiles'

// The library, the queue and sign-ins: the rules behind 1.19.0's fixes.

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else {
    failures++
    console.log(`  FAIL  ${name} ${detail}`)
  }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const list = (ids: string) => ids.split('').map((id) => ({ id }) as Song)
const ids = (songs: Song[] | null) => (songs ?? []).map((song) => song.id).join('')

console.log('\n== Removing from a playlist ==')
assert('the entry where it is', playlistIndex(list('abcd'), 2, list('abcd')) === 2)
assert('found again after the playlist changed elsewhere', playlistIndex(list('abcd'), 2, list('xxabcd')) === 4)
assert('the same copy of a song that is in it twice', playlistIndex(list('abab'), 2, list('abab')) === 2 && playlistIndex(list('abab'), 0, list('babab')) === 1)
assert('nothing when it is gone already', playlistIndex(list('abcd'), 2, list('abd')) === -1 && playlistIndex(list('aba'), 2, list('ab')) === -1)
assert('nothing for a place that is not there', playlistIndex(list('ab'), 7, list('ab')) === -1)

console.log('\n== Which albums a sync reads ==')
const album: Album = { id: 'a', name: 'A', songCount: 10, changed: '1' }
assert('one that is new', needsReading(album, undefined, 0))
assert('not one that is all there', !needsReading(album, { ...album, kultrSongs: 10 }, 10))
assert('one the server changed', needsReading({ ...album, changed: '2' }, { ...album, kultrSongs: 10 }, 10))
assert('one whose songs never arrived', needsReading(album, { ...album, kultrSongs: -1 }, 0))
assert('one from before Kultr kept count, with songs missing', needsReading(album, album, 6))
assert('not one from then that is complete', !needsReading(album, album, 10))
assert('not one whose server counts differently', !needsReading(album, { ...album, kultrSongs: 9 }, 9))

console.log('\n== Files a scan did not find ==')
const scan = missingTracks(['f/a.mp3', 'f/b/c.mp3', 'f/bb/d.mp3', 'f/e.mp3'], new Set(['f/a.mp3']), 'f', ['b', 'e.mp3'])
assert('gone ones go, unreadable ones stay', eq(scan, { gone: ['f/bb/d.mp3'], kept: ['f/b/c.mp3', 'f/e.mp3'] }), JSON.stringify(scan))

console.log('\n== The queue ==')
const long = Array.from({ length: 800 }, (_, i) => i)
const saved = sessionWindow(long, 700)
assert('a long queue is saved around what plays', saved.queue.length === 500 && saved.queue[saved.index] === 700)
assert('at its start and end too', sessionWindow(long, 0).queue[0] === 0 && sessionWindow(long, 799).queue[sessionWindow(long, 799).index] === 799)
assert('a short one whole', eq(sessionWindow([1, 2, 3], 1), { queue: [1, 2, 3], index: 1 }))
const at = (index: number, repeat: 'off' | 'all' | 'one') => nextIndex({ queue: [1, 2, 3], index, repeat })
assert('what comes next', at(0, 'off') === 1 && at(2, 'off') === null && at(2, 'all') === 0 && at(1, 'one') === 1)
const order = list('abcd')
assert('a song added next goes after the one playing, unshuffled too', ids(addToUnshuffled(order, list('x'), order[1], 'next')) === 'abxcd')
assert('one added at the end goes to the end', ids(addToUnshuffled(order, list('x'), order[1], 'end')) === 'abcdx')
const mixed = [...list('ab'), { id: 'k', kultrKarousel: true } as Song]
assert('but before what Karousel added', ids(addToUnshuffled(mixed, list('x'), mixed[0], 'end')) === 'abxk')
assert('no old order, nothing to add to', addToUnshuffled(null, list('x'), null, 'end') === null)

console.log('\n== Plays that could not be sent ==')
const day = 24 * 60 * 60 * 1000
const refusal = (code: number) => ({ name: 'SubsonicApiError', code })
assert('kept while the server is away', keepPlay(0, { name: 'NetworkError' }, 90 * day))
assert('dropped when the song is gone', !keepPlay(0, refusal(70), day))
assert('kept through a passing refusal', keepPlay(0, refusal(40), 3 * day) && keepPlay(0, refusal(0), 13 * day))
assert('but not forever', !keepPlay(0, refusal(0), 15 * day))

console.log('\n== Staying signed in ==')
const profile = { id: 'x', label: 'X', serverUrl: 'https://x', username: 'demo-user', password: 'made-up', authMode: 'token' as const }
const written = savedProfiles([profile, { ...profile, id: 'y', sessionOnly: true }])
assert('each server by its own answer', written[0].password === 'made-up' && written[1].password === '')

console.log('\n== Downloads the server no longer has ==')
const infos = [
  { songId: 'old', owner: 'here', title: 'Blue  Sky', artist: 'Demo', album: 'Days' },
  { songId: 'far', owner: 'there', title: 'Far', artist: 'Demo' },
  { songId: 'bare', title: 'Intro' },
]
const strays = findStrays(['a', 'old', 'far', 'bare', 'unknown'], new Set(['a']), new Map(infos.map((info) => [info.songId, info])), 'here')
assert('found, and the ones of another server apart', eq(strays, { gone: ['old', 'bare', 'unknown'], elsewhere: ['far'] }), JSON.stringify(strays))
const fresh = [
  { id: 'n1', title: 'Blue Sky', artist: 'demo', album: 'Best of' },
  { id: 'n2', title: 'blue sky', artist: 'Demo', album: 'Days' },
  { id: 'n3', title: 'Intro', artist: 'Someone' },
] as Song[]
const copies = newerCopies(infos, fresh)
assert('the new entry of the same song, on the same album first', copies.get('old')?.id === 'n2' && copies.size === 1)

if (failures) {
  console.error(`\n${failures} failed.`)
  process.exit(1)
}
console.log('\nAll library assertions passed.')
