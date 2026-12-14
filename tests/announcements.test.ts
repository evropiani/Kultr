import { ANNOUNCEMENTS_URLS, compareVersions, fits, loadAnnouncements, parseAnnouncements, waitingAnnouncements } from '@/lib/announcements'

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else { failures++; console.log(`  FAIL  ${name} ${detail}`) }
}

const file = JSON.stringify({
  announcements: [
    {
      id: 'kinema-2027',
      title: ' Try Kinema ',
      body: 'Films and series.\nFrom your Jellyfin server.',
      link: 'https://github.com/evropiani/Kinema',
      button: 'See Kinema',
      apps: ['KTube', 'kultr'],
      platforms: ['web'],
      versionBelow: '1.16.0',
    },
    { id: 'no-title' },
    { title: 'No id' },
    'not an object',
    { id: 7, title: 'Hello', link: 'kultr.cc', apps: [], versionFrom: '2' },
  ],
})

console.log('\n== The file is read, broken entries are skipped ==')
const all = parseAnnouncements(file) ?? []
assert('two usable announcements, in order', JSON.stringify(all.map((a) => a.id)) === '["kinema-2027","7"]', `-> ${all.map((a) => a.id)}`)
assert('the title is trimmed', all[0]?.title === 'Try Kinema')
assert('the body keeps its new line', all[0]?.body === 'Films and series.\nFrom your Jellyfin server.')
assert('link and button', all[0]?.link === 'https://github.com/evropiani/Kinema' && all[0]?.button === 'See Kinema')
assert('a link without a scheme is no link', all[1]?.link === undefined)
assert('an empty list means every app', all[1]?.apps === undefined)
assert('no body is an empty body', all[1]?.body === '')

console.log('\n== Broken files show nothing ==')
assert('a JSON mistake gives null', parseAnnouncements('{ "announcements": [ { "id": "a", } ] }') === null)
assert('an error page gives null', parseAnnouncements('<html>Not found</html>') === null)
assert('an empty list', parseAnnouncements('{ "announcements": [] }')?.length === 0)
assert('no list', parseAnnouncements('{}')?.length === 0)

console.log('\n== Apps, platforms and versions ==')
const item = { id: 'a', title: 'A', body: '', apps: ['Kultr'], platforms: ['Web', 'desktop'], versionFrom: '1.2', versionBelow: '1.16.0' }
assert('fits Kultr on the web', fits(item, 'Kultr', 'web', '1.15.1'))
assert('names ignore case', fits(item, 'kultr', 'desktop', '1.2.0'))
assert('not another app', !fits(item, 'KTube', 'web', '1.15.1'))
assert('not another platform', !fits(item, 'Kultr', 'android', '1.15.1'))
assert('not at versionBelow', !fits(item, 'Kultr', 'web', '1.16.0'))
assert('not before versionFrom', !fits(item, 'Kultr', 'web', '1.1.9'))
assert('no limits fit everyone', fits({ id: 'b', title: 'B', body: '' }, 'Kultr', 'web', '1.16.0'))

console.log('\n== Versions compare number by number ==')
assert('1.5.2 < 1.6', compareVersions('1.5.2', '1.6') === -1)
assert('1.10.0 > 1.9.9', compareVersions('1.10.0', '1.9.9') === 1)
assert('2.0 = 2.0.0', compareVersions('2.0', '2.0.0') === 0)
assert('v2.3.0 = 2.3', compareVersions('v2.3.0', '2.3') === 0)

console.log('\n== Closed ones stay closed ==')
const list = [
  { id: 'a', title: 'A', body: '' },
  { id: 'b', title: 'B', body: '' },
  { id: 'c', title: 'C', body: '', apps: ['KTube'] },
]
assert('only b is left', JSON.stringify(waitingAnnouncements(list, new Set(['a']), 'Kultr', 'web', '1.16.0').map((a) => a.id)) === '["b"]')

async function loading() {
  console.log('\n== evropiani.com first, kultr.cc when it can\'t answer ==')
  assert('evropiani.com is asked first', ANNOUNCEMENTS_URLS[0] === 'https://evropiani.com/announcements.json')
  assert('kultr.cc is the fallback', ANNOUNCEMENTS_URLS[1] === 'https://kultr.cc/announcements.json')
  const good = JSON.stringify({ announcements: [{ id: 'one', title: 'One' }] })
  const answers: Record<string, () => { ok: boolean; text: () => Promise<string> }> = {
    up: () => ({ ok: true, text: async () => good }),
    down: () => { throw new TypeError('Failed to fetch') },
    error: () => ({ ok: false, text: async () => 'Not found' }),
    broken: () => ({ ok: true, text: async () => '<html>' }),
  }
  const asked: string[] = []
  const get = async (url: string) => { asked.push(url); return answers[url]() }
  let got = await loadAnnouncements(get, ['up', 'down'])
  assert('the first one answers', got?.[0]?.id === 'one' && asked.join() === 'up', `-> ${asked}`)
  for (const first of ['down', 'error', 'broken']) {
    asked.length = 0
    got = await loadAnnouncements(get, [first, 'up'])
    assert(`after "${first}" the next one is asked`, got?.[0]?.id === 'one' && asked.join() === `${first},up`, `-> ${asked}`)
  }
  got = await loadAnnouncements(get, ['down', 'error', 'broken'])
  assert('nothing when none works', got === null)
}

void loading().then(() => {
  console.log(failures === 0 ? '\nALL ANNOUNCEMENT CHECKS PASSED\n' : `\n${failures} ANNOUNCEMENT CHECK(S) FAILED\n`)
  process.exit(failures === 0 ? 0 : 1)
})
