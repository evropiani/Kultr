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
import { moveIntoAlbums } from '../src/sync/arrange'
import type { Song } from '../src/api/types'
import type { OfflineTrack } from '../src/db'
import type { DirectoryHandle } from '../src/lib/filesystem'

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

/** As much of Chromium's folder handles as Kultr uses, in memory. */
function browserFolder(name = 'Music'): DirectoryHandle {
  const inside = new Map<string, DirectoryHandle | Blob>()
  const none = () => Object.assign(new Error('not there'), { name: 'NotFoundError' })
  const checked = (entry: string) => {
    if (entry.includes('/')) throw new TypeError('Name is not allowed.')
    return entry
  }
  const file = (entry: string) => ({
    kind: 'file' as const,
    name: entry,
    getFile: async () => new File([inside.get(entry) as Blob], entry),
    createWritable: async () => {
      let data: Blob
      return { write: async (blob: Blob | BufferSource | string) => void (data = blob as Blob), close: async () => void inside.set(entry, data) }
    },
  })
  return {
    kind: 'directory',
    name,
    async getFileHandle(entry, options) {
      if (!inside.has(checked(entry)) && !options?.create) throw none()
      return file(entry)
    },
    async getDirectoryHandle(entry, options) {
      if (!inside.has(checked(entry))) {
        if (!options?.create) throw none()
        inside.set(entry, browserFolder(entry))
      }
      return inside.get(entry) as DirectoryHandle
    },
    async removeEntry(entry) {
      const there = inside.get(checked(entry))
      if (!there) throw none()
      if (!(there instanceof Blob) && !(await there.values().next()).done) throw Object.assign(new Error('not empty'), { name: 'InvalidModificationError' })
      inside.delete(entry)
    },
    async *values() {
      for (const [entry, what] of inside) yield what instanceof Blob ? file(entry) : what
    },
  }
}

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
      downloads: { own: async () => ({ path: await onDisk.makeOwn(join(base, 'Music')), name: 'Music/Kultr' }), pick: async () => choice, check: onDisk.check, list: onDisk.list, move: onDisk.move, write: onDisk.write, remove: onDisk.remove },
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
  assert('a song lands in the folder of its album', name === 'Sherine - Btmanna Ansak/01 Btmanna Ansak [a1].mp3' && readFileSync(join(root, name), 'utf8') === 'music', name)
  assert('nothing else is left there', readdirSync(root).length === 1)
  const guest = fileNameFor({ ...song, id: 'a2', artist: 'Sherine feat. Someone', track: 2 } as Song, 'Sherine')
  assert('a guest does not split the album', guest.startsWith('Sherine - Btmanna Ansak/02 '), guest)
  assert('a second disc has its number in front', fileNameFor({ ...song, discNumber: 2 } as Song).includes('/2-01 '))
  const dots = fileNameFor({ ...song, artist: '.38 Special', album: 'Vol. A/B...' } as Song)
  assert('a folder name is fine on Windows and not hidden on Linux', dots.split('/').length === 2 && /^[^.].*[^. ]$/.test(dots.split('/')[0]), dots)
  assert('it is found again', (await listFolder(folder)).has(name))
  assert('it can be read back', (await (await readFromFolder(folder, name))?.text()) === 'music')
  assert('a song that is not there reads as none', (await readFromFolder(folder, 'other.mp3')) === null)

  await writeToFolder(folder, name, new Blob(['better']))
  assert('downloading again replaces it', readFileSync(join(root, name), 'utf8') === 'better' && readdirSync(root).length === 1)

  await writeToFolder(folder, guest, new Blob(['two']))
  assert('deleting a song leaves the others of its album', (await deleteFromFolder(folder, guest)) && existsSync(join(root, name)))
  assert('it can be deleted, and its empty folder goes too', (await deleteFromFolder(folder, name)) && readdirSync(root).length === 0)
  assert('deleting it twice is fine', await deleteFromFolder(folder, name))

  writeFileSync(join(base, 'outside.txt'), 'mine')
  for (const bad of ['../outside.txt', '..', '', 'a/../../outside.txt', 'a/b/c.mp3', '/a.mp3', 'a/', 'a\\b.mp3']) {
    assert(`"${bad}" is no file name`, (await fails(onDisk.write(root, bad, new Uint8Array(1)))) && (await fails(onDisk.remove(root, bad))) && (await fails(onDisk.move(root, bad, 'x.mp3'))))
  }
  assert('files beside the folder stay as they are', readFileSync(join(base, 'outside.txt'), 'utf8') === 'mine')

  if (process.getuid?.() !== 0) {
    await writeToFolder(folder, name, new Blob(['music']))
    mkdirSync(join(root, 'lost+found'), { mode: 0 })
    assert('a folder in it that may not be read hides nothing else', [...(await listFolder(folder))].join() === name)
    rmSync(join(root, 'lost+found'), { recursive: true })
    await deleteFromFolder(folder, name)
    chmodSync(root, 0o500)
    assert('a folder that cannot be written to is an error', await fails(writeToFolder(folder, name, new Blob(['x']))))
    chmodSync(root, 0o700)
  }

  // Arabic, Japanese and the like take several bytes a letter; a file name holds 255.
  const long = { ...song, title: 'ش'.repeat(120), artist: '音'.repeat(120), album: 'ي'.repeat(120) } as Song
  await writeToFolder(folder, fileNameFor(long), new Blob(['x']))
  assert('long names in any script fit', readdirSync(root).length === 1 && fileNameFor(long).endsWith('[a1].mp3'))
  await deleteFromFolder(folder, fileNameFor(long))

  // Downloads of 1.23.1: every song in the folder itself.
  const row = (songId: string, fileName: string): OfflineTrack => ({ songId, fileName, size: 1, contentType: 'audio/flac', savedAt: 0, destination: 'folder' })
  const old = [row('a1', 'one.flac'), row('a1-new', 'one.flac'), row('b', 'two.flac'), row('c', 'unknown.flac'), row('d', 'gone.flac'), row('e', 'Album/there.flac'), row('f', 'moved.flac')]
  for (const file of ['one.flac', 'two.flac', 'unknown.flac']) writeFileSync(join(root, file), file)
  await onDisk.write(root, 'Album/there.flac', new TextEncoder().encode('there'))
  // Kultr was closed between moving this one and noting it.
  await onDisk.write(root, 'Album/moved.flac', new TextEncoder().encode('moved'))
  const saved = new Map(old.map((one) => [one.songId, one.fileName]))
  const result = await moveIntoAlbums(
    folder,
    old,
    (one) => (one.songId === 'c' ? null : `Album/${one.fileName}`),
    async (one) => void saved.set(one.songId, one.fileName),
  )
  assert('old downloads move into their album', result.moved === 3 && readFileSync(join(root, 'Album/one.flac'), 'utf8') === 'one.flac' && !existsSync(join(root, 'one.flac')), JSON.stringify(result))
  assert('two entries for one file both follow it', saved.get('a1') === 'Album/one.flac' && saved.get('a1-new') === 'Album/one.flac')
  assert('one that nothing is known of stays', saved.get('c') === 'unknown.flac' && existsSync(join(root, 'unknown.flac')))
  assert('one that is gone is left alone', saved.get('d') === 'gone.flac' && result.failed === 1)
  assert('one moved already is only noted', saved.get('f') === 'Album/moved.flac' && readFileSync(join(root, 'Album/moved.flac'), 'utf8') === 'moved')
  const entries = [...new Set(saved.values())].filter((one) => one !== 'gone.flac').sort().join()
  assert('every file has its entry', [...(await listFolder(folder))].sort().join() === entries, entries)
  writeFileSync(join(root, 'clash.flac'), 'new')
  assert('a move never replaces a file', (await fails(onDisk.move(root, 'clash.flac', 'Album/one.flac'))) && readFileSync(join(root, 'clash.flac'), 'utf8') === 'new' && readFileSync(join(root, 'Album/one.flac'), 'utf8') === 'one.flac')

  // In a browser: the same through its own handles, which know one folder at a time.
  const web = browserFolder()
  await writeToFolder(web, name, new Blob(['music']))
  assert('a browser makes the album folder too', [...(await listFolder(web))].join() === name && (await (await readFromFolder(web, name))?.text()) === 'music')
  await writeToFolder(web, 'flat.mp3', new Blob(['old']))
  assert('and still finds a download without one', (await listFolder(web)).has('flat.mp3') && (await readFromFolder(web, 'flat.mp3')) !== null)
  assert('and moves nothing there', (await moveIntoAlbums(web, [row('g', 'flat.mp3')], () => 'Album/flat.mp3', async () => undefined)).moved === 0)
  assert('and takes the empty folder away', (await deleteFromFolder(web, name)) && [...(await listFolder(web))].join() === 'flat.mp3' && (await deleteFromFolder(web, name)))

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
