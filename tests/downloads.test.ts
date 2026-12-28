import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as onDisk from '../desktop/downloads.cjs'
import {
  deleteFromFolder,
  ensureFolderPermission,
  fileNameFor,
  getStoredFolder,
  listFolder,
  ownDownloadFolder,
  pickDownloadFolder,
  readFromFolder,
  supportsFolderDownloads,
  writeToFolder,
} from '../src/lib/filesystem'
import type { Song } from '../src/api/types'

// "Sync offline" into a folder, in the desktop app: the page's side
// (src/lib/filesystem.ts) on top of the main process's (desktop/downloads.cjs),
// with a real folder.

let failures = 0
function assert(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name} ${detail}`)
  else {
    failures++
    console.log(`  FAIL  ${name} ${detail}`)
  }
}
const fails = (work: Promise<unknown>) => work.then(() => false, () => true)

async function run() {
  const base = mkdtempSync(join(tmpdir(), 'kultr-downloads-'))
  const root = join(base, 'Kultr')
  mkdirSync(root)

  let pickerAsked = 0
  let choice: { path: string; name: string } | null = { path: root, name: 'Kultr' }
  const page = globalThis as unknown as { window: unknown; fetch: unknown }
  page.window = {
    // What Chromium does in the desktop app: every folder is turned down.
    showDirectoryPicker: async () => {
      pickerAsked++
      throw Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' })
    },
    kultrDesktop: {
      fileUrl: (folder: string, rel: string) => join(folder, rel),
      downloads: { own: async () => ({ path: await onDisk.makeOwn(join(base, 'Music')), name: 'Music/Kultr' }), pick: async () => choice, list: onDisk.list, write: onDisk.write, remove: onDisk.remove },
    },
  }
  page.fetch = async (url: string) => (existsSync(url) ? new Response(readFileSync(url)) : new Response(null, { status: 404 }))

  assert('the desktop app can save to a folder', supportsFolderDownloads())
  const own = await ownDownloadFolder()
  const ownPath = join(base, 'Music', 'Kultr')
  assert('Kultr makes its own folder', own?.name === 'Music/Kultr' && existsSync(ownPath) && pickerAsked === 0)
  await writeToFolder(own!, 'song.mp3', new Blob(['music']))
  assert('and saves there', readFileSync(join(ownPath, 'song.mp3'), 'utf8') === 'music')
  await ownDownloadFolder()
  assert('asking again keeps what is in it', existsSync(join(ownPath, 'song.mp3')))
  rmSync(ownPath, { recursive: true })
  assert('a deleted one is noticed', !(await ensureFolderPermission((await getStoredFolder())!)))
  assert('and made again', (await ownDownloadFolder()) !== null && existsSync(ownPath))

  const picked = await pickDownloadFolder()
  assert('the chosen folder is taken', picked?.name === 'Kultr' && pickerAsked === 0)

  // As after a restart: only what was stored is left.
  const folder = (await getStoredFolder())!
  assert('it is there again after a restart, without asking', folder?.name === 'Kultr' && (await ensureFolderPermission(folder)))

  const song = { id: 'a1', title: 'Btmanna Ansak', artist: 'Sherine', album: 'Btmanna Ansak', suffix: 'mp3', track: 1 } as Song
  const name = fileNameFor(song)
  await writeToFolder(folder, name, new Blob(['music']))
  assert('a song lands in the folder', readFileSync(join(root, name), 'utf8') === 'music', name)
  assert('nothing else is left there', readdirSync(root).length === 1)
  assert('it is found again', (await listFolder(folder)).has(name))
  assert('it can be read back', (await (await readFromFolder(folder, name))?.text()) === 'music')
  assert('a song that is not there reads as none', (await readFromFolder(folder, 'other.mp3')) === null)

  await writeToFolder(folder, name, new Blob(['better']))
  assert('downloading again replaces it', readFileSync(join(root, name), 'utf8') === 'better' && readdirSync(root).length === 1)

  assert('it can be deleted', (await deleteFromFolder(folder, name)) && readdirSync(root).length === 0)
  assert('deleting it twice is fine', await deleteFromFolder(folder, name))

  writeFileSync(join(base, 'outside.txt'), 'mine')
  for (const bad of ['../outside.txt', '..', '', 'a/b.mp3', 'a\\b.mp3']) {
    assert(`"${bad}" is no file name`, (await fails(onDisk.write(root, bad, new Uint8Array(1)))) && (await fails(onDisk.remove(root, bad))))
  }
  assert('files beside the folder stay as they are', readFileSync(join(base, 'outside.txt'), 'utf8') === 'mine')

  if (process.getuid?.() !== 0) {
    chmodSync(root, 0o500)
    assert('a folder that cannot be written to is an error', await fails(writeToFolder(folder, name, new Blob(['x']))))
    chmodSync(root, 0o700)
  }

  // Arabic, Japanese and the like take several bytes a letter; a file name holds 255.
  const long = { ...song, title: 'ش'.repeat(120), artist: '音'.repeat(120), album: 'ي'.repeat(120) } as Song
  await writeToFolder(folder, fileNameFor(long), new Blob(['x']))
  assert('long names in any script fit', readdirSync(root).length === 1 && fileNameFor(long).endsWith('[a1].mp3'))

  rmSync(root, { recursive: true })
  assert('a folder that is gone is noticed', !(await ensureFolderPermission(folder)))
  assert('and nothing counts as deleted from it', !(await deleteFromFolder(folder, name)))

  choice = null
  assert('cancelling chooses nothing', (await pickDownloadFolder()) === null && (await getStoredFolder())?.name === 'Kultr')

  rmSync(base, { recursive: true, force: true })
  console.log(failures ? `\n${failures} failure(s)` : '\nall good')
  process.exit(failures ? 1 : 0)
}
void run()
