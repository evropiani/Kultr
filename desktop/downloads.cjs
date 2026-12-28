// The folder "Sync offline" saves songs in, for the desktop app. Written by
// the main process and not by the page: in a Flatpak every folder someone
// picks is handed over under /run/user, where Chromium lets no page write, and
// a page would lose the folder with every restart.
//
// Songs sit in the folder itself, so a name never leads anywhere else.

const crypto = require('node:crypto')
const fsp = require('node:fs/promises')
const path = require('node:path')

function fileIn(root, name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new Error('Not a file name')
  return path.join(root, name)
}

/** Kultr's own folder inside the music folder, made when it isn't there yet. */
async function makeOwn(music) {
  const own = path.join(music, 'Kultr')
  await fsp.mkdir(own, { recursive: true })
  return own
}

/** The name of every file in the folder. Throws when the folder can't be read. */
async function list(root) {
  const entries = await fsp.readdir(root, { withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map((entry) => entry.name)
}

/** Saves a file. Under its own name only once all of it is there: half a song never looks like one. */
async function write(root, name, bytes) {
  const target = fileIn(root, name)
  const part = path.join(root, `.kultr-${crypto.randomBytes(6).toString('hex')}.part`)
  try {
    await fsp.writeFile(part, Buffer.from(bytes))
    await fsp.rename(part, target)
  } catch (err) {
    await fsp.rm(part, { force: true }).catch(() => {})
    throw err
  }
}

/** Deletes a file; one that is gone already is fine. Throws when the folder itself is gone. */
async function remove(root, name) {
  const target = fileIn(root, name)
  await fsp.readdir(root)
  await fsp.rm(target, { force: true })
}

module.exports = { fileIn, list, makeOwn, write, remove }
