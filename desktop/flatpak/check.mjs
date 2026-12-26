// Installs the Flatpak the way people do, from a repository like the one on
// evropiani.com, starts Kultr and looks at it, then brings out a newer build
// and checks that `flatpak update` fetches it. Needs release/flatpak/repo
// (build.mjs) and a display (xvfb-run). Signs with a key made for the check.
//
//   xvfb-run -a dbus-run-session -- flatpak/with-sound.sh node flatpak/check.mjs
//
// For GitHub's machines: it installs, changes and stops the Kultr of whoever
// runs it.
import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.CI) {
  console.error('This check changes the Kultr installed here. Set CI=1 to run it anyway.')
  process.exit(1)
}

const ID = 'com.evropiani.Kultr'
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'release', 'flatpak')
const work = mkdtempSync(join(tmpdir(), 'kultr-flatpak-'))
const site = join(work, 'site')
const { version } = JSON.parse(readFileSync(join(here, '..', '..', 'package.json'), 'utf8'))

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
function assert(name, cond, detail = '') {
  if (!cond) failures++
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

// ------------------------------------------------------- a key and a server --

const keys = join(work, 'gpg')
mkdirSync(keys, { mode: 0o700 })
const gpg = (...args) => run('gpg', ['--homedir', keys, '--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase', '', ...args])
gpg('--quick-generate-key', 'Kultr check', 'rsa3072', 'sign', '1d')
const fingerprint = /^fpr:+([0-9A-F]+):/m.exec(gpg('--with-colons', '--list-secret-keys'))[1]
const secret = execFileSync('gpg', ['--homedir', keys, '--batch', '--export-secret-keys', fingerprint]).toString('base64')

const server = createServer((req, res) => {
  const file = join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!file.startsWith(site) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Length': statSync(file).size })
  createReadStream(file).pipe(res)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = `http://127.0.0.1:${server.address().port}`
/** Runs beside the server, which has to go on answering. */
const beside = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options })
    let text = ''
    child.stdout.on('data', (part) => { text += part })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(text.trim()) : reject(new Error(`${command} ${args.join(' ')} ended with ${code}\n${text}`))))
  })
const publish = (repo) =>
  beside(join(here, 'publish.sh'), [repo, site, address], {
    cwd: work,
    env: { ...process.env, KULTR_FLATPAK_KEY: secret, KULTR_FLATPAK_FINGERPRINT: fingerprint },
  })

// ----------------------------------------------------------- what it can read --

const music = join(homedir(), 'Music')
const elsewhere = join(homedir(), 'kultr-check-elsewhere')
const config = join(homedir(), '.var', 'app', ID, 'config', 'Kultr')
for (const folder of [music, elsewhere, config, join(homedir(), '.config')]) mkdirSync(folder, { recursive: true })
// A desktop writes down which folder is the music folder; Flatpak reads it there.
const folders = join(homedir(), '.config', 'user-dirs.dirs')
if (!existsSync(folders)) writeFileSync(folders, 'XDG_MUSIC_DIR="$HOME/Music"\n')
writeFileSync(join(music, 'kultr-check.mp3'), 'one')
writeFileSync(join(elsewhere, 'kultr-check.mp3'), 'two')
writeFileSync(join(config, 'music-folders.json'), JSON.stringify([music, elsewhere]))

/** Asks Kultr's page to run `code`, over Chromium's debugging port. */
async function inPage(code) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const pages = await (await fetch('http://127.0.0.1:9333/json')).json()
      const page = pages.find((one) => one.type === 'page' && one.url.startsWith('http://127.0.0.1:418'))
      if (!page) throw new Error('no page yet')
      const socket = new WebSocket(page.webSocketDebuggerUrl)
      return await new Promise((resolve, reject) => {
        socket.onerror = () => reject(new Error('the page went away'))
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true } }))
        socket.onmessage = ({ data }) => {
          const { result } = JSON.parse(data)
          socket.close()
          resolve(result.exceptionDetails ? `error: ${result.exceptionDetails.exception?.description}` : result.result.value)
        }
      })
    } catch {
      await wait(1000)
    }
  }
  throw new Error('Kultr did not open within a minute')
}

try {
  console.log('\n== It installs from the link ==')
  console.log(await publish(join(out, 'repo')))
  await beside('flatpak', ['install', '--user', '--noninteractive', `${address}/Kultr.flatpakref`])
  const commit = () => run('flatpak', ['info', '--user', '--show-commit', ID])
  const first = commit()
  const info = run('flatpak', ['info', '--user', ID])
  assert('the version is the one in package.json', new RegExp(`Version: ${version.replaceAll('.', '\\.')}$`, 'm').test(info), version)
  assert('it comes from the evropiani remote', /Origin: evropiani$/m.test(info))
  await beside('flatpak', ['update', '--user', '--appstream', 'evropiani'])
  const listed = join(homedir(), '.local', 'share', 'flatpak', 'appstream', 'evropiani', 'x86_64', 'active', 'appstream.xml')
  const listing = existsSync(listed) ? readFileSync(listed, 'utf8') : ''
  assert('the software apps can show it', listing.includes(`<id>${ID}</id>`))
  const pictures = [...listing.matchAll(/<image type="source"[^>]*>([^<]+)</g)].map((match) => match[1])
  const asked = readFileSync(join(here, `${ID}.metainfo.xml`), 'utf8').match(/<image>/g).length
  assert('with every screenshot', pictures.length === asked, `${pictures.length} of ${asked}`)
  assert('and a description', /<description>\s*<p>[^<]{40}/.test(listing))
  for (const [kind, link] of [['homepage', 'https://evropiani.com/Kultr/'], ['contact', 'https://discord.com/users/']]) {
    assert(`and the ${kind} link`, listing.includes(`<url type="${kind}">${link}`))
  }
  console.log(run('flatpak', ['info', '--user', '--show-permissions', ID]))

  console.log('\n== It starts ==')
  const kultr = spawn('flatpak', ['run', ID, '--remote-debugging-port=9333'], { stdio: 'inherit' })
  const desktop = JSON.parse(await inPage('new Promise((done) => setTimeout(() => done(JSON.stringify({ version: window.kultrDesktop?.version, text: document.body.innerText.length, title: document.title })), 3000))'))
  assert('the page is there', desktop.text > 20, `${desktop.title}, ${desktop.text} letters`)
  assert('it is the right version', desktop.version === version, desktop.version)
  const start = JSON.parse(await inPage(`(async () => {
    const screen = () => document.querySelector('.start')
    const button = screen()?.querySelector('button')
    const says = button?.textContent ?? ''
    button?.click()
    await new Promise((done) => setTimeout(done, 400))
    const fading = screen() ? Number(getComputedStyle(screen()).opacity) : -1
    await new Promise((done) => setTimeout(done, 1200))
    return JSON.stringify({ says, fading, gone: !screen() })
  })()`))
  assert('it opens with the start screen', start.says.length > 3, start.says)
  assert('the button fades it away', start.fading > 0 && start.fading < 1 && start.gone, `${start.fading} on the way, ${start.gone ? 'gone' : 'still there'} after`)

  console.log('\n== The files it may use ==')
  const list = (folder) => inPage(`window.kultrDesktop.listFiles(${JSON.stringify(folder)}, ['mp3']).then((all) => all.files.map((file) => file.rel).join())`)
  assert('it reads the music folder', String(await list(music)).includes('kultr-check.mp3'))
  const other = String(await list(elsewhere))
  assert('it does not see the rest of the home folder', other.startsWith('error'), other.split('\n')[0])
  await inPage(`window.kultrDesktop.editing.replaceLocal(${JSON.stringify(music)}, 'kultr-check.mp3', new TextEncoder().encode('edited'))`)
  assert('it saves an edited song', readFileSync(join(music, 'kultr-check.mp3'), 'utf8') === 'edited')

  console.log('\n== The computer’s volume ==')
  const loud = await inPage(`new Promise((done) => {
    const volume = window.kultrDesktop.volume
    volume.watch(true)
    setTimeout(() => volume.set(37).then((now) => done(String(now))), 2500)
  })`)
  const sink = run('pactl', ['get-sink-volume', '@DEFAULT_SINK@']).split('\n')[0]
  assert('it can change it from its sandbox', loud === '37' && /\b37%/.test(sink), `${loud}; ${sink}`)

  console.log('\n== A second start finds the first ==')
  const second = spawn('flatpak', ['run', ID], { stdio: 'inherit' })
  const ended = await Promise.race([new Promise((resolve) => second.on('close', () => resolve(true))), wait(20000).then(() => false)])
  assert('the second one ends by itself', ended)
  assert('the first one is still open', kultr.exitCode === null)

  run('flatpak', ['kill', ID])
  await wait(1000)

  console.log('\n== An update arrives ==')
  writeFileSync(join(out, 'build', 'files', 'share', 'kultr-check'), 'newer')
  await beside('flatpak', ['build-export', '--disable-sandbox', join(work, 'newer'), join(out, 'build'), 'stable'])
  await publish(join(work, 'newer'))
  await beside('flatpak', ['update', '--user', '--noninteractive', ID])
  assert('flatpak update brings the newer build', commit() !== first, `${first.slice(0, 10)} to ${commit().slice(0, 10)}`)
} finally {
  server.close()
  rmSync(work, { recursive: true, force: true })
  for (const folder of [music, elsewhere]) rmSync(join(folder, 'kultr-check.mp3'), { force: true })
}
console.log(failures === 0 ? '\nALL FLATPAK CHECKS PASSED\n' : `\n${failures} FLATPAK CHECK(S) FAILED\n`)
process.exit(failures === 0 ? 0 : 1)
