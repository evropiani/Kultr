import { isPlain, serverAddresses, serverKind, serverVersion, spokenAddress } from '@/lib/serverAddress'

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else { failures++; console.log(`  FAIL  ${name} ${detail}`) }
}
const tries = (typed: string, http: boolean, ...wanted: string[]) => {
  const got = serverAddresses(typed, http)
  assert(JSON.stringify(typed), JSON.stringify(got) === JSON.stringify(wanted), `-> ${got.join(' ') || 'nothing'}`)
}

console.log('\n== What a typed address may mean ==')
tries('music.example.com', true, 'https://music.example.com', 'http://music.example.com', 'http://music.example.com:4533')
tries('music.example.com', false, 'https://music.example.com')
tries('  192.168.1.10:4533/ ', true, 'https://192.168.1.10:4533', 'http://192.168.1.10:4533')
tries('nas/music', true, 'https://nas/music', 'http://nas/music', 'http://nas:4533/music')
tries('HTTP://nas:4533', true, 'http://nas:4533')
tries('http://nas:4533', false, 'http://nas:4533')
tries('https://music.example.com/app/#/login', true, 'https://music.example.com')
tries('music.example.com/app/', false, 'https://music.example.com')
tries('[fd00::1]:4533', true, 'https://[fd00::1]:4533', 'http://[fd00::1]:4533')

console.log('\n== What is no address ==')
for (const typed of ['', '   ', 'my music', 'ftp://nas', 'me@example.com', 'nas:port', 'https://']) tries(typed, true)

console.log('\n== What a server is called ==')
assert('its kind', serverKind('navidrome') === 'Navidrome' && serverKind(undefined) === 'Subsonic')
assert('its version', serverVersion('0.58.0 (9dbe0c18)') === '0.58.0' && serverVersion('') === '' && serverVersion(undefined) === '')
assert('its address as people say it', spokenAddress('https://music.example.com/') === 'music.example.com' && spokenAddress('http://nas:4533') === 'nas:4533')
assert('whether it can be read on the way', isPlain('http://nas:4533') && !isPlain('https://nas') && !isPlain('http://127.0.0.1:4533') && !isPlain(''))

console.log(`\n==== ${failures} failure(s) ====`)
process.exit(failures ? 1 : 0)
