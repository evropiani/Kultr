// The folder "Sync offline" saves songs in, for the desktop app. Written by
// the main process and not by the page: in a Flatpak every folder someone
// picks is handed over under /run/user, where Chromium lets no page write, and
// a page would lose the folder with every restart.
//
// Songs sit in a folder for each album ("Artist - Album/01 Title.mp3"), one
// step down and no further. A name never leads anywhere else.

const crypto = require('node:crypto')
const fsp = require('node:fs/promises')
const path = require('node:path')

/** A file still being written. Not a song yet, so it is never listed. */
const UNFINISHED = /^\.kultr-\w+\.part$/

/** The path of `name` in the folder: a file, or a folder and a file in it with "/" between them. */
function fileIn(root, name) {
  const parts = typeof name === 'string' ? name.split('/') : []
  if (!parts.length || parts.length > 2 || parts.some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))) {
    throw new Error('Not a file name')
  }
  return path.join(root, ...parts)
}

/** Kultr's own folder inside the music folder, made when it isn't there yet. */
async function makeOwn(music) {
  const own = path.join(music, 'Kultr')
  await fsp.mkdir(own, { recursive: true })
  return own
}

/** Throws when the folder can't be read: it is gone, or on a drive that isn't there. */
async function check(root) {
  await fsp.readdir(root)
}

/** The name of every file in the folder and in the album folders inside it. Throws when the folder can't be read. */
async function list(root) {
  const names = []
  const add = (entries, prefix) => {
    for (const entry of entries) if (entry.isFile() && !UNFINISHED.test(entry.name)) names.push(prefix + entry.name)
  }
  const entries = await fsp.readdir(root, { withFileTypes: true })
  add(entries, '')
  for (const entry of entries) {
    // One that may not be read, such as lost+found on a drive, holds none of Kultr's songs.
    if (entry.isDirectory()) add(await fsp.readdir(path.join(root, entry.name), { withFileTypes: true }).catch(() => []), `${entry.name}/`)
  }
  return names
}

/** Saves a file. Under its own name only once all of it is there: half a song never looks like one. */
async function write(root, name, bytes) {
  const target = fileIn(root, name)
  await check(root)
  const part = path.join(root, `.kultr-${crypto.randomBytes(6).toString('hex')}.part`)
  try {
    await fsp.writeFile(part, Buffer.from(bytes))
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.rename(part, target)
  } catch (err) {
    await fsp.rm(part, { force: true }).catch(() => {})
    throw err
  }
}

/** Takes away the album folder a file was in, if nothing at all is left there. */
async function tidy(root, file) {
  const folder = path.dirname(file)
  if (folder !== path.join(root)) await fsp.rmdir(folder).catch(() => {})
}

/** Gives a file another name. Fine when that has happened already; never over another file. */
async function move(root, from, to) {
  const source = fileIn(root, from)
  const target = fileIn(root, to)
  const there = (file) => fsp.stat(file).then(() => true, () => false)
  if (await there(target)) {
    if (await there(source)) throw new Error('A file with that name is there already')
    return
  }
  if (!(await there(source))) throw new Error('The file is not there')
  await fsp.mkdir(path.dirname(target), { recursive: true })
  await fsp.rename(source, target)
  await tidy(root, source)
}

/** Deletes a file; one that is gone already is fine. Throws when the folder itself is gone. */
async function remove(root, name) {
  const target = fileIn(root, name)
  await check(root)
  await fsp.rm(target, { force: true })
  await tidy(root, target)
}

module.exports = { check, fileIn, list, makeOwn, move, remove, write }
