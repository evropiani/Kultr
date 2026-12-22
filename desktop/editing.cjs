// Song editing, the parts the page can't do itself.
//
// Navidrome never writes music files, so Kultr saves an edited song straight
// into the server's music folder over SFTP or WebDAV, with a login of its own
// (a seedbox's, say). That login is kept here, per server, in the app's data
// folder, the password encrypted by the system (safeStorage); it is never in
// the page's storage and so never in a settings export. Before a file is
// replaced, its original is kept here for a week so the edit can be undone.
//
// The page edits the bytes; this file connects, finds, uploads and swaps.

const { app, net, safeStorage } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const path = require('node:path')
const { handleOwn } = require('./guard.cjs')
const { swapInto } = require('./swap.cjs')

const KEEP_DAYS = 7
const say = (english, german) => (app.getLocale().toLowerCase().startsWith('de') ? german : english)

class EditError extends Error {}

/**
 * The swap on the server was cut off and nobody can say how it ended: the
 * original may be missing there. The copy kept here must stay.
 */
class UnsureError extends EditError {}
const unsure = () =>
  new UnsureError(
    say(
      "The connection dropped while the file was being replaced, and the server can't be reached to see how it ended. The original is kept: once the server answers again, check the song, and put the original back under Settings → Song editing if it's missing.",
      'Die Verbindung ist beim Ersetzen der Datei abgebrochen, und der Server ist nicht erreichbar, um nachzusehen, wie es ausging. Das Original ist gesichert: Sobald der Server wieder antwortet, prüfe den Song und stelle das Original unter Einstellungen → Songs bearbeiten wieder her, falls er fehlt.',
    ),
  )
/** It failed, and the original is in its place on the server: looked up, not guessed. */
class UnchangedError extends EditError {}
const nothingChanged = (why) =>
  new UnchangedError(
    say(
      `The file on the server couldn't be replaced: ${why}. Nothing was changed.`,
      `Die Datei auf dem Server konnte nicht ersetzt werden: ${why}. Nichts wurde geändert.`,
    ),
  )

/** The message that reaches the page: ours as they are, anything else shortened. */
function describe(err) {
  const text = String(err?.message ?? err ?? '')
  return text.length > 160 ? text.slice(0, 160) + '…' : text
}

/** Runs `work`, turning a failure into a message the page shows as it is. */
function handle(channel, work) {
  handleOwn(channel, async (event, ...args) => {
    try {
      return { ok: true, value: await work(event, ...args) }
    } catch (err) {
      if (err instanceof EditError) return { ok: false, error: err.message }
      console.warn(`[kultr] ${channel} failed`, err)
      return { ok: false, error: describe(err) }
    }
  })
}

// -------------------------------------------------------------- remote paths --

const parentPath = (p) => {
  const slash = p.lastIndexOf('/')
  if (slash < 0) return ''
  const parent = p.slice(0, slash)
  return !parent && p.startsWith('/') ? '/' : parent
}
const joinPath = (folder, name) => (!folder ? name : folder.endsWith('/') ? folder + name : `${folder}/${name}`)
/** A hidden name next to `p` (Navidrome skips names starting with a dot). */
const sibling = (p, suffix) => joinPath(parentPath(p), `.${p.slice(p.lastIndexOf('/') + 1)}.${suffix}`)

// --------------------------------------------------------------- connections --

const dataDir = () => path.join(app.getPath('userData'), 'editing')
const connectionsFile = () => path.join(dataDir(), 'connections.json')

function readConnections() {
  try {
    const all = JSON.parse(fs.readFileSync(connectionsFile(), 'utf8'))
    return all && typeof all === 'object' ? all : {}
  } catch {
    return {}
  }
}

function writeConnections(all) {
  fs.mkdirSync(dataDir(), { recursive: true })
  const file = connectionsFile()
  fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2), { mode: 0o600 })
  fs.renameSync(file + '.tmp', file)
}

/** Passwords for when the system can't encrypt: only until Kultr closes. */
const memoryPasswords = new Map()

function storePassword(profileId, password, entry) {
  if (safeStorage.isEncryptionAvailable()) {
    entry.password = safeStorage.encryptString(password).toString('base64')
    memoryPasswords.delete(profileId)
  } else {
    delete entry.password
    memoryPasswords.set(profileId, password)
  }
}

function passwordOf(profileId, entry) {
  if (entry?.password && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(entry.password, 'base64'))
    } catch {
      return null
    }
  }
  return memoryPasswords.get(profileId) ?? null
}

/** What the page sees of a connection: never the password. */
function shown(profileId, entry) {
  if (!entry) return null
  const { password: _secret, ...rest } = entry
  return { ...rest, hasPassword: Boolean(passwordOf(profileId, entry)), savedOnly: !safeStorage.isEncryptionAvailable() }
}

const text = (value, max = 1024) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

handle('kultr:edit-connection', (_event, profileId) => shown(profileId, readConnections()[profileId]))

handle('kultr:edit-connection-save', (_event, profileId, draft, password) => {
  if (typeof profileId !== 'string' || !draft || typeof draft !== 'object') throw new EditError('Nothing to save.')
  const all = readConnections()
  const old = all[profileId]
  const entry = {
    kind: draft.kind === 'webdav' ? 'webdav' : 'sftp',
    host: text(draft.host),
    port: Math.min(65535, Math.max(1, Number(draft.port) || 22)),
    username: text(draft.username, 256),
    musicFolder: text(draft.musicFolder),
  }
  // What Kultr learned stays while the server and folder stay the same.
  const sameServer = old && old.kind === entry.kind && old.host === entry.host && old.port === entry.port
  const sameFolder = sameServer && old.username === entry.username && old.musicFolder === entry.musicFolder
  if (sameServer && old.hostKey) entry.hostKey = old.hostKey
  if (sameFolder && old.serverPrefix != null) {
    entry.serverPrefix = old.serverPrefix
    entry.remotePrefix = old.remotePrefix
  }
  if (typeof password === 'string' && password) storePassword(profileId, password, entry)
  else if (old?.password) entry.password = old.password
  all[profileId] = entry
  writeConnections(all)
  return shown(profileId, entry)
})

handle('kultr:edit-connection-forget', (_event, profileId) => {
  const all = readConnections()
  delete all[profileId]
  memoryPasswords.delete(profileId)
  writeConnections(all)
  return null
})

handle('kultr:edit-connection-forget-key', (_event, profileId) => {
  const all = readConnections()
  if (all[profileId]) {
    delete all[profileId].hostKey
    writeConnections(all)
  }
  return shown(profileId, all[profileId])
})

handle('kultr:edit-connection-learn', (_event, profileId, serverPrefix, remotePrefix) => {
  const all = readConnections()
  if (all[profileId] && typeof serverPrefix === 'string' && typeof remotePrefix === 'string') {
    all[profileId].serverPrefix = serverPrefix
    all[profileId].remotePrefix = remotePrefix
    writeConnections(all)
  }
  return shown(profileId, all[profileId])
})

// --------------------------------------------------------------------- SFTP --

let ssh2 = null
const loadSsh2 = () => (ssh2 ??= require('ssh2'))

const fingerprint = (key) => 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')

/**
 * One SFTP call. ssh2 never answers a call made on a connection that is gone,
 * so every call also ends when the connection does.
 */
function sftpCall({ sftp, lost }, method, ...args) {
  const call = new Promise((resolve, reject) => sftp[method](...args, (err, value) => (err ? reject(err) : resolve(value))))
  return Promise.race([call, lost])
}

/** Why an SFTP call failed, in words. */
function sftpProblem(err) {
  const code = err?.code
  if (code === 2) return say('the file or folder is not there', 'die Datei oder der Ordner fehlt')
  if (code === 3) return say('permission denied', 'keine Berechtigung')
  return describe(err)
}

/** One SFTP connection, signed in. */
async function connectSftp(profileId, entry, password) {
  const { Client } = loadSsh2()
  const client = new Client()
  let seen = null
  const changed = { value: false }
  await new Promise((resolve, reject) => {
    const failed = (why) =>
      new EditError(
        say(
          `Couldn't sign in to ${entry.host} over SFTP: ${why}. Check the address, port, user name and password.`,
          `Anmeldung bei ${entry.host} über SFTP fehlgeschlagen: ${why}. Prüfe Adresse, Port, Benutzername und Passwort.`,
        ),
      )
    client
      .on('ready', resolve)
      // A server that hangs up before the greeting is no error to ssh2.
      .on('close', () => reject(failed(say('the server hung up', 'der Server hat aufgelegt'))))
      .on('error', (err) => {
        if (changed.value) {
          reject(
            new EditError(
              say(
                "The server's key has changed since Kultr last connected. If you didn't change the server, someone may be in between. Forget the key in Settings → Song editing to trust the new one.",
                'Der Schlüssel des Servers hat sich seit der letzten Verbindung geändert. Wenn du den Server nicht geändert hast, könnte jemand dazwischen sein. Vergiss den Schlüssel unter Einstellungen → Songs bearbeiten, um dem neuen zu vertrauen.',
              ),
            ),
          )
        } else {
          const why = err?.level === 'client-authentication' ? say('the user name or password was not accepted', 'Benutzername oder Passwort wurden nicht angenommen') : describe(err)
          reject(failed(why))
        }
      })
      .connect({
        host: entry.host,
        port: entry.port || 22,
        username: entry.username,
        password,
        readyTimeout: 20000,
        keepaliveInterval: 15000,
        // Trusts the server's key the first time and refuses a different one later.
        hostVerifier: (key) => {
          seen = fingerprint(key)
          if (entry.hostKey && entry.hostKey !== seen) {
            changed.value = true
            return false
          }
          return true
        },
      })
  })
  const sftp = await new Promise((resolve, reject) => client.sftp((err, value) => (err ? (client.end(), reject(err)) : resolve(value))))
  const lost = new Promise((_resolve, reject) => {
    const drop = () => reject(new Error(say('the connection was lost', 'die Verbindung ist abgebrochen')))
    client.on('close', drop).on('end', drop)
    sftp.on('close', drop)
    // Without a listener an error on the line would take the whole app down.
    client.on('error', (err) => {
      console.warn('[kultr] SFTP connection lost', describe(err))
      drop()
    })
  })
  lost.catch(() => {})
  if (seen && !entry.hostKey) {
    entry.hostKey = seen
    const all = readConnections()
    if (all[profileId]) {
      all[profileId].hostKey = seen
      writeConnections(all)
    }
  }
  return { client, sftp, lost }
}

async function openSftp(profileId, entry, password) {
  let line = await connectSftp(profileId, entry, password)
  const end = () => {
    try {
      line.sftp.end()
    } catch {
      /* already closed */
    }
    line.client.end()
  }
  const reconnect = async () => {
    end()
    line = await connectSftp(profileId, entry, password)
  }

  return {
    async size(p) {
      try {
        const stats = await sftpCall(line, 'stat', p)
        return stats.isFile() ? stats.size : null
      } catch {
        return null
      }
    },
    async replace(p, bytes, progress) {
      const upload = sibling(p, 'kultr-upload')
      const old = sibling(p, 'kultr-old')
      const local = path.join(os.tmpdir(), `kultr-upload-${crypto.randomUUID()}`)
      await fsp.writeFile(local, bytes)
      try {
        await sftpCall(line, 'unlink', upload).catch(() => {})
        await sftpCall(line, 'fastPut', local, upload, { concurrency: 32, chunkSize: 32768, step: (done, _chunk, total) => progress(done / Math.max(1, total)) })
        const uploaded = await this.size(upload)
        if (uploaded !== bytes.length) throw new EditError(say("The upload didn't arrive whole. Nothing was changed.", 'Der Upload kam nicht vollständig an. Nichts wurde geändert.'))
      } catch (err) {
        await sftpCall(line, 'unlink', upload).catch(() => {})
        if (err instanceof EditError) throw err
        throw new EditError(say(`Uploading failed: ${sftpProblem(err)}. Nothing was changed.`, `Hochladen fehlgeschlagen: ${sftpProblem(err)}. Nichts wurde geändert.`))
      } finally {
        await fsp.rm(local, { force: true })
      }
      const { state, why } = await swapInto(
        {
          size: async (q) => {
            try {
              return (await sftpCall(line, 'stat', q)).size
            } catch (err) {
              if (err?.code === 2) return null
              throw err
            }
          },
          rename: (from, to) => sftpCall(line, 'rename', from, to),
          remove: (q) => sftpCall(line, 'unlink', q),
          reconnect,
        },
        { target: p, upload, old, bytes: bytes.length },
      )
      if (state === 'unchanged') throw nothingChanged(sftpProblem(why))
      if (state === 'unsure') throw unsure()
    },
    close: end,
  }
}

// ------------------------------------------------------------------- WebDAV --

function openWebdav(entry, password) {
  let address = entry.host.trim()
  if (!address.includes('://')) address = 'https://' + address
  if (!address.endsWith('/')) address += '/'
  let base
  try {
    base = new URL(address)
  } catch {
    base = null
  }
  if (!base || (base.protocol !== 'https:' && base.protocol !== 'http:')) {
    throw new EditError(say("That WebDAV address doesn't look right. It should start with https://.", 'Diese WebDAV-Adresse sieht nicht richtig aus. Sie sollte mit https:// beginnen.'))
  }
  const authorization = 'Basic ' + Buffer.from(`${entry.username}:${password}`).toString('base64')
  const urlOf = (p) => {
    const url = new URL(base.href)
    const parts = p.split('/').filter(Boolean).map(encodeURIComponent)
    url.pathname = url.pathname.replace(/\/+$/, '') + '/' + parts.join('/')
    return url
  }

  /** One request; the body is sent in pieces so the upload can show how far it is. */
  const request = (method, url, headers = {}, body = null, progress = null) =>
    new Promise((resolve, reject) => {
      const lib = url.protocol === 'http:' ? http : https
      const req = lib.request(url, { method, headers: { Authorization: authorization, ...headers, ...(body ? { 'Content-Length': body.length } : {}) }, timeout: 60000 }, (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          if (res.statusCode === 401 || res.statusCode === 403) {
            reject(new EditError(say("The WebDAV server didn't accept the user name and password.", 'Der WebDAV-Server hat Benutzername und Passwort nicht angenommen.')))
          } else resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') })
        })
      })
      req.on('timeout', () => req.destroy(new Error(say('the server stopped answering', 'der Server antwortet nicht mehr'))))
      req.on('error', (err) => reject(err instanceof EditError ? err : new EditError(say(`The WebDAV server couldn't be reached: ${describe(err)}`, `Der WebDAV-Server war nicht erreichbar: ${describe(err)}`))))
      if (!body) return req.end()
      let sent = 0
      const piece = 256 * 1024
      const next = () => {
        while (sent < body.length) {
          const end = Math.min(body.length, sent + piece)
          const more = req.write(body.subarray(sent, end))
          sent = end
          progress?.(sent / body.length)
          if (!more) return req.once('drain', next)
        }
        req.end()
      }
      next()
    })

  return {
    async size(p) {
      const answer = await request('PROPFIND', urlOf(p), { Depth: '0', 'Content-Type': 'application/xml' })
      if (answer.status === 404) return null
      if (answer.status !== 207 && answer.status !== 200) throw new EditError(say(`The WebDAV server answered ${answer.status}.`, `Der WebDAV-Server antwortete ${answer.status}.`))
      // The first response is the item itself.
      const first = answer.body.split(/<(?:[\w-]+:)?response[\s>]/i)[1] ?? ''
      if (/<(?:[\w-]+:)?collection\b/i.test(first)) return null
      const length = /<(?:[\w-]+:)?getcontentlength[^>]*>\s*(\d+)\s*</i.exec(first)
      return length ? Number(length[1]) : null
    },
    async replace(p, bytes, progress) {
      const upload = sibling(p, 'kultr-upload')
      const put = await request('PUT', urlOf(upload), { 'Content-Type': 'application/octet-stream' }, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), progress)
      if (put.status < 200 || put.status >= 300) {
        throw new EditError(say(`Uploading failed (the server answered ${put.status}). Nothing was changed.`, `Hochladen fehlgeschlagen (der Server antwortete ${put.status}). Nichts wurde geändert.`))
      }
      // WebDAV replaces in one step, but its answer can get lost, and some
      // servers take the old file away first. So look before saying anything.
      const move = async () => {
        const moved = await request('MOVE', urlOf(upload), { Destination: urlOf(p).href, Overwrite: 'T' })
        return moved.status >= 200 && moved.status < 300 ? null : say(`the server answered ${moved.status}`, `der Server antwortete ${moved.status}`)
      }
      let why
      try {
        why = await move()
        if (why === null) return
      } catch (err) {
        why = describe(err).replace(/[.!]+$/, '')
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 1500))
        try {
          const there = await this.size(p)
          const waiting = await this.size(upload)
          if (there !== null && waiting === null) return
          if (there !== null) {
            await request('DELETE', urlOf(upload)).catch(() => {})
            throw nothingChanged(why)
          }
          // The old file is gone and the new one still waits: finish the job.
          if (waiting !== null && (await move()) === null) return
        } catch (err) {
          if (err instanceof UnchangedError) throw err
        }
      }
      throw unsure()
    },
    close() {},
  }
}

// ----------------------------------------------------------------- sessions --

const sessions = new Map()

handle('kultr:edit-open', async (_event, profileId) => {
  const entry = readConnections()[profileId]
  if (!entry?.host || !entry?.username) {
    throw new EditError(say("Set up how Kultr reaches your server's music files first (Settings → Song editing).", 'Richte zuerst ein, wie Kultr die Musikdateien deines Servers erreicht (Einstellungen → Songs bearbeiten).'))
  }
  const password = passwordOf(profileId, entry)
  if (!password) {
    throw new EditError(say("The password for your server's files is missing. Enter it again in Settings → Song editing.", 'Das Passwort für die Dateien deines Servers fehlt. Gib es unter Einstellungen → Songs bearbeiten erneut ein.'))
  }
  const files = entry.kind === 'webdav' ? openWebdav(entry, password) : await openSftp(profileId, entry, password)
  const id = crypto.randomUUID()
  sessions.set(id, files)
  return id
})

const session = (id) => {
  const files = sessions.get(id)
  if (!files) throw new EditError(say('The connection to your server closed. Try again.', 'Die Verbindung zum Server wurde geschlossen. Versuche es noch einmal.'))
  return files
}

handle('kultr:edit-size', (_event, id, p) => session(id).size(String(p)))

handle('kultr:edit-replace', async (event, id, p, bytes, job) => {
  if (!(bytes instanceof Uint8Array)) throw new EditError('Nothing to upload.')
  const report = (fraction) => {
    if (!event.sender.isDestroyed()) event.sender.send('kultr:edit-progress', job, fraction)
  }
  try {
    await session(id).replace(String(p), bytes, report)
  } catch (err) {
    // Said in the answer rather than thrown: the page has to know whether the
    // copy of the original may go, and an error crosses over as words only.
    if (err instanceof UnsureError) return { unsure: err.message }
    throw err
  }
  report(1)
  return { unsure: null }
})

handle('kultr:edit-close', (_event, id) => {
  sessions.get(id)?.close()
  sessions.delete(id)
  return true
})

// ------------------------------------------------------------- Navidrome --

/**
 * Where a song's file is, from Navidrome's own API, which tells admins the
 * real path (Subsonic only gives a made-up one). Asked from here, where no
 * browser rule stands between Kultr and the server.
 */
handle('kultr:navidrome-location', async (_event, serverUrl, username, password, songId) => {
  const base = String(serverUrl).replace(/\/+$/, '')
  const login = await net.fetch(base + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const auth = login.ok ? await login.json().catch(() => null) : null
  if (!auth?.token) {
    throw new EditError(say("Navidrome didn't let Kultr ask where the file is. Editing needs a Navidrome admin account.", 'Navidrome hat Kultr nicht nach dem Ort der Datei fragen lassen. Bearbeiten braucht ein Navidrome-Adminkonto.'))
  }
  if (!auth.isAdmin) throw new EditError(say('Saving to the server needs a Navidrome admin account.', 'Speichern auf dem Server braucht ein Navidrome-Adminkonto.'))
  const get = async (p) => {
    const response = await net.fetch(base + p, { headers: { 'X-ND-Authorization': `Bearer ${auth.token}` } })
    return response.ok ? response.json().catch(() => null) : null
  }
  const song = await get('/api/song/' + encodeURIComponent(songId))
  if (!song?.path) return null
  const location = { path: String(song.path), libraryPath: typeof song.libraryPath === 'string' ? song.libraryPath : null, size: Number(song.size) || null }
  if (!location.path.startsWith('/') && !location.libraryPath && song.libraryId != null) {
    const library = await get('/api/library/' + encodeURIComponent(song.libraryId)).catch(() => null)
    if (typeof library?.path === 'string') location.libraryPath = library.path
  }
  return location
})

// ------------------------------------------------------------ local files --

/** Replaces a file in a music folder that was picked in Kultr: a copy is written beside it, then swapped in. */
function registerLocal(resolveInside) {
  handle('kultr:local-replace', async (_event, root, rel, bytes) => {
    const full = resolveInside(root, rel)
    if (!full) throw new EditError(say("That file isn't in one of your music folders.", 'Diese Datei liegt in keinem deiner Musikordner.'))
    if (!(bytes instanceof Uint8Array)) throw new EditError('Nothing to save.')
    const temp = path.join(path.dirname(full), `.${path.basename(full)}.kultr-upload`)
    try {
      await fsp.writeFile(temp, bytes)
      await fsp.rename(temp, full)
    } catch (err) {
      await fsp.rm(temp, { force: true })
      throw new EditError(say(`The file couldn't be written: ${describe(err)}`, `Die Datei konnte nicht geschrieben werden: ${describe(err)}`))
    }
    return true
  })
}

// ------------------------------------------------------------------ backups --

const backupDir = () => path.join(app.getPath('userData'), 'edit-backups')
const backupList = () => path.join(backupDir(), 'backups.json')

function readBackups() {
  try {
    const items = JSON.parse(fs.readFileSync(backupList(), 'utf8'))
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

function writeBackups(items) {
  fs.mkdirSync(backupDir(), { recursive: true })
  fs.writeFileSync(backupList() + '.tmp', JSON.stringify(items, null, 2))
  fs.renameSync(backupList() + '.tmp', backupList())
}

const expiry = (backup) => backup.date + KEEP_DAYS * 24 * 3600 * 1000

/** Deletes the copies older than a week, and files the list no longer knows. */
function purgeBackups() {
  try {
    const now = Date.now()
    const items = readBackups()
    const keep = items.filter((backup) => expiry(backup) >= now)
    const known = new Set([...keep.map((backup) => backup.fileName), 'backups.json'])
    if (fs.existsSync(backupDir())) {
      for (const name of fs.readdirSync(backupDir())) if (!known.has(name)) fs.rmSync(path.join(backupDir(), name), { force: true })
    }
    if (keep.length !== items.length) writeBackups(keep)
  } catch (err) {
    console.warn('[kultr] could not tidy the edit backups', err)
  }
}

const safeExtension = (name) => (/^[a-z0-9]{1,5}$/i.test(name ?? '') ? name.toLowerCase() : 'bin')

handle('kultr:backup-add', async (_event, info, bytes) => {
  if (!(bytes instanceof Uint8Array) || !info || typeof info !== 'object') throw new EditError('Nothing to keep.')
  fs.mkdirSync(backupDir(), { recursive: true })
  const id = crypto.randomUUID()
  const fileName = `${id}.${safeExtension(info.extension)}`
  await fsp.writeFile(path.join(backupDir(), fileName), bytes)
  const backup = {
    id,
    profileId: String(info.profileId ?? ''),
    songId: String(info.songId ?? ''),
    title: String(info.title ?? ''),
    artist: info.artist ? String(info.artist) : null,
    remotePath: String(info.remotePath ?? ''),
    local: Boolean(info.local),
    root: info.root ? String(info.root) : null,
    rel: info.rel ? String(info.rel) : null,
    fileName,
    date: Date.now(),
    size: bytes.length,
  }
  writeBackups([backup, ...readBackups()])
  return backup
})

handle('kultr:backup-list', () => {
  purgeBackups()
  return readBackups().map((backup) => ({ ...backup, expires: expiry(backup) }))
})

handle('kultr:backup-read', async (_event, id) => {
  const backup = readBackups().find((item) => item.id === id)
  if (!backup) throw new EditError(say('The backup file is gone.', 'Die Sicherung ist nicht mehr da.'))
  try {
    return new Uint8Array(await fsp.readFile(path.join(backupDir(), backup.fileName)))
  } catch {
    throw new EditError(say('The backup file is gone.', 'Die Sicherung ist nicht mehr da.'))
  }
})

handle('kultr:backup-remove', (_event, id) => {
  const items = readBackups()
  const backup = items.find((item) => item.id === id)
  if (backup) fs.rmSync(path.join(backupDir(), backup.fileName), { force: true })
  writeBackups(items.filter((item) => item.id !== id))
  return true
})

function setupEditing({ resolveInside }) {
  registerLocal(resolveInside)
  purgeBackups()
  // Kultr can stay open for days; tidy up a few times a day too.
  setInterval(purgeBackups, 6 * 3600 * 1000).unref?.()
}

module.exports = { setupEditing, sibling }
