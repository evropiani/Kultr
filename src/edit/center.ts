import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { isForeign, type Album, type Song } from '@/api/types'
import { maybeClient } from '@/api/subsonic'
import { deleteAnalyses } from '@/db'
import { isLocalId, localBlob, localLocation } from '@/local/files'
import { isLocalProfile, useAuth } from '@/store/auth'
import { useOffline } from '@/store/offline'
import { useSync } from '@/store/sync'
import { t } from '@/i18n'
import { EditError, type Bytes } from './bytes'
import { EDITABLE_EXTENSIONS } from './formats'
import { absolutePath, learnPrefix, pathCandidates, type ServerLocation } from './serverPaths'

/**
 * Song editing in the desktop app: who may edit, reaching the server's music
 * files, and saving an edited song there (the original kept on this computer
 * for a week, then Navidrome asked to scan). The counterpart of Kultr for
 * iOS's EditingCenter. The web version has none of it: a browser can't open
 * SFTP, and a seedbox's WebDAV doesn't take uploads from a web page.
 */

export interface FileConnection {
  kind: 'sftp' | 'webdav'
  /** SFTP: the host name. WebDAV: the whole address of the folder it starts at. */
  host: string
  port: number
  username: string
  /** Where the music folder is, as this connection sees it. Empty: Kultr finds it. */
  musicFolder: string
  serverPrefix?: string | null
  remotePrefix?: string | null
  /** The SFTP server's key, trusted on the first connection and checked on every later one. */
  hostKey?: string | null
  hasPassword?: boolean
  /** The system can't encrypt passwords here, so the password lasts until Kultr closes. */
  savedOnly?: boolean
}

export interface EditBackup {
  id: string
  profileId: string
  songId: string
  title: string
  artist: string | null
  remotePath: string
  local: boolean
  root: string | null
  rel: string | null
  fileName: string
  date: number
  expires: number
  size: number
}

/** What the desktop app's main process does for the editor (see desktop/editing.cjs). */
export interface EditingBridge {
  connection(profileId: string): Promise<FileConnection | null>
  saveConnection(profileId: string, draft: FileConnection, password: string | null): Promise<FileConnection>
  forgetConnection(profileId: string): Promise<null>
  forgetHostKey(profileId: string): Promise<FileConnection | null>
  learn(profileId: string, serverPrefix: string, remotePrefix: string): Promise<FileConnection | null>
  open(profileId: string): Promise<string>
  size(session: string, path: string): Promise<number | null>
  /** `unsure` says, in words, that nobody knows how the swap ended; null when the file is replaced. */
  replace(session: string, path: string, bytes: Bytes, onProgress?: (fraction: number) => void): Promise<{ unsure: string | null }>
  close(session: string): Promise<boolean>
  navidromeLocation(serverUrl: string, username: string, password: string, songId: string): Promise<ServerLocation | null>
  replaceLocal(root: string, rel: string, bytes: Bytes): Promise<boolean>
  addBackup(info: Record<string, unknown>, bytes: Bytes): Promise<EditBackup>
  backups(): Promise<EditBackup[]>
  readBackup(id: string): Promise<Bytes>
  removeBackup(id: string): Promise<boolean>
}

export function editingBridge(): EditingBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { kultrDesktop?: { editing?: EditingBridge } }).kultrDesktop?.editing ?? null
}

export const KEEP_DAYS = 7

export interface AlbumEdit {
  album: Album
  songs: Song[]
}

interface EditingState {
  /** Whether each server's account is an admin, as last seen (kept so it is known offline). */
  admins: Record<string, boolean>
  /** The song being edited, while its editor is open. */
  song: Song | null
  /** The album whose songs are being edited together. */
  album: AlbumEdit | null
  /** Bumped when a connection or a backup changes, so views read them again. */
  version: number
  edit: (song: Song) => void
  editAlbum: (album: Album, songs: Song[]) => void
  close: () => void
  bump: () => void
  refreshAdmin: () => Promise<void>
}

export const useEditing = create<EditingState>()(
  persist(
    (set, get) => ({
      admins: {},
      song: null,
      album: null,
      version: 0,
      edit: (song) => {
        if (canEditSong(song)) set({ song, album: null })
      },
      editAlbum: (album, songs) => {
        const editable = songs.filter((song) => canEditSong(song))
        if (editable.length) set({ album: { album, songs: editable }, song: null })
      },
      close: () => set({ song: null, album: null }),
      bump: () => set({ version: get().version + 1 }),
      async refreshAdmin() {
        const profile = useAuth.getState().activeProfile()
        const client = maybeClient()
        if (!editingBridge() || !profile || isLocalProfile(profile) || !client) return
        try {
          const user = await client.getUser(profile.username)
          if (!user) return
          set({ admins: { ...get().admins, [profile.id]: user.adminRole === true } })
        } catch {
          /* offline: keep what was seen last */
        }
      },
    }),
    {
      name: 'kultr.editing',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ admins: state.admins }),
    },
  ),
)

const extensionOf = (name: string | undefined) => {
  const base = (name ?? '').split('/').pop() ?? ''
  return base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : ''
}

/** The file type of a song: what the server says, or its path's. */
export const songExtension = (song: Song) => (song.suffix || extensionOf(song.path)).toLowerCase()

/** Whether the Edit entries show for `song`: music on this computer, or any song for a server admin, and only in the desktop app. */
export function canEditSong(song: Song, admins = useEditing.getState().admins): boolean {
  if (!editingBridge()) return false
  if (isForeign(song) || song.isVideo) return false
  const ext = songExtension(song)
  if (ext && !EDITABLE_EXTENSIONS.includes(ext)) return false
  if (isLocalId(song.id)) return true
  const profile = useAuth.getState().activeProfile()
  if (!profile || isLocalProfile(profile)) return false
  return admins[profile.id] === true
}

/** The same, kept up to date as the admin check comes in. */
export function useCanEdit(song: Song): boolean {
  const admins = useEditing((state) => state.admins)
  const activeId = useAuth((state) => state.activeId)
  void activeId
  return canEditSong(song, admins)
}

/** Whether the editor is there at all for the account in use (admin, or music on this computer). */
export function useEditingAvailable(): boolean {
  const admins = useEditing((state) => state.admins)
  const profile = useAuth((state) => state.profiles.find((entry) => entry.id === state.activeId) ?? null)
  if (!editingBridge() || !profile) return false
  return isLocalProfile(profile) || admins[profile.id] === true
}

function bridge(): EditingBridge {
  const found = editingBridge()
  if (!found) throw new EditError(t('Editing songs works in the Kultr app for Windows and Linux.'))
  return found
}

function activeServer() {
  const profile = useAuth.getState().activeProfile()
  if (!profile || isLocalProfile(profile)) throw new EditError(t("Kultr isn't signed in to the server."))
  return profile
}

// ----------------------------------------------------------- connection --

/** The connection for the server in use, without its password. */
export async function currentConnection(): Promise<FileConnection | null> {
  const profile = useAuth.getState().activeProfile()
  if (!profile || isLocalProfile(profile) || !editingBridge()) return null
  return bridge().connection(profile.id)
}

export const isComplete = (connection: FileConnection | null | undefined): connection is FileConnection =>
  Boolean(connection?.host.trim() && connection.username.trim())

/** A first guess for a new connection: SFTP on the music server's own host (port 2222 on seedboxes.cc). */
export function suggestedConnection(): FileConnection {
  const connection: FileConnection = { kind: 'sftp', host: '', port: 22, username: '', musicFolder: '' }
  const profile = useAuth.getState().activeProfile()
  try {
    const host = new URL(profile?.serverUrl ?? '').hostname
    connection.host = host
    if (host.endsWith('seedboxes.cc')) connection.port = 2222
  } catch {
    /* no address */
  }
  return connection
}

/** An open connection to the server's files. */
export interface FilesSession {
  id: string
  close: () => Promise<void>
}

export async function openFiles(): Promise<FilesSession> {
  const profile = activeServer()
  const id = await bridge().open(profile.id)
  useEditing.getState().bump()
  return { id, close: async () => void (await bridge().close(id).catch(() => null)) }
}

/** Where the song's file is on the file connection; learns the folders the first time. */
export async function locateOnServer(song: Song, session: FilesSession): Promise<string> {
  const profile = activeServer()
  const b = bridge()
  const creds = maybeClient()?.credentials ?? profile
  const location =
    (await b.navidromeLocation(creds.serverUrl, creds.username, creds.password, song.id).catch(() => null)) ??
    ({ path: song.path ?? '', libraryPath: null, size: song.size ?? null } satisfies ServerLocation)
  const connection = await b.connection(profile.id)
  const expected = location.size ?? song.size ?? null
  let found: string | null = null
  if (location.path && connection) {
    for (const candidate of pathCandidates(location, connection).slice(0, 24)) {
      const size = await b.size(session.id, candidate)
      if (size !== null && (expected === null || size === expected)) {
        found = candidate
        break
      }
    }
  }
  if (!found) {
    throw new EditError(
      t(
        "Kultr couldn't find “%@” in your server's files (Navidrome has it at %@). Set the music folder in Settings → Song editing.",
        song.title,
        absolutePath(location) ?? location.path,
      ),
    )
  }
  const absolute = absolutePath(location)
  if (connection && connection.serverPrefix == null && absolute) {
    const learned = learnPrefix(absolute, found)
    if (learned) await b.learn(profile.id, learned.server, learned.remote)
  }
  return found
}

/** Signs in to the files and looks for a song there; says what was found, for the Test button. */
export async function testConnection(sample: Song | null): Promise<string> {
  let session: FilesSession | null = null
  try {
    session = await openFiles()
    if (!sample) return t('Signed in.')
    const path = await locateOnServer(sample, session)
    return t('Signed in, and found “%@” at %@.', sample.title, path)
  } catch (err) {
    return (err as Error).message
  } finally {
    await session?.close()
  }
}

// ------------------------------------------------------------- the file --

/** The song's original file, to edit: from its music folder, or downloaded from the server untouched. */
export async function fetchOriginal(song: Song, onProgress: (fraction: number | null) => void): Promise<Bytes> {
  if (isLocalId(song.id)) {
    const { folder } = await localLocation(song)
    if (folder.kind !== 'desktop' || !folder.path) {
      throw new EditError(t('Kultr can only save songs from folders opened in the desktop app. Add this folder again in Settings → Music on this computer.'))
    }
    onProgress(1)
    return new Uint8Array(await (await localBlob(song)).arrayBuffer())
  }
  const client = maybeClient()
  if (!client) throw new EditError(t("Kultr isn't connected to the server."))
  let response: Response
  try {
    response = await fetch(client.downloadUrl(song.id), { credentials: 'omit' })
  } catch {
    throw new EditError(t("The server couldn't be reached to get the file."))
  }
  const type = response.headers.get('content-type') ?? ''
  if (!response.ok || /json|xml/i.test(type)) {
    throw new EditError(t("The server didn't send the file. Downloads may be switched off for this account."))
  }
  const total = Number(response.headers.get('content-length')) || song.size || 0
  if (!response.body) return new Uint8Array(await response.arrayBuffer())
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    received += value.length
    onProgress(total ? Math.min(1, received / total) : null)
  }
  const out = new Uint8Array(received)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

// ---------------------------------------------------------------- saving --

/**
 * Replaces the song's file with `edited`: `original` is kept as a backup
 * first. The caller tells Navidrome (or the library here) afterwards.
 */
export async function saveEdited(
  song: Song,
  original: Bytes,
  edited: Bytes,
  target: { session: FilesSession; path: string } | null,
  onProgress: (fraction: number) => void,
): Promise<void> {
  const b = bridge()
  const profileId = useAuth.getState().activeId ?? ''
  const extension = songExtension(song) || 'bin'
  if (isLocalId(song.id)) {
    const { folder, rel } = await localLocation(song)
    if (folder.kind !== 'desktop' || !folder.path) throw new EditError(t('Kultr can only save songs from folders opened in the desktop app. Add this folder again in Settings → Music on this computer.'))
    const backup = await b.addBackup(
      { profileId, songId: song.id, title: song.title, artist: song.artist, remotePath: `${folder.path}/${rel}`, local: true, root: folder.path, rel, extension },
      original,
    )
    try {
      await b.replaceLocal(folder.path, rel, edited)
    } catch (err) {
      await b.removeBackup(backup.id).catch(() => null)
      throw err
    }
    onProgress(1)
    useEditing.getState().bump()
    return
  }
  if (!target) throw new EditError(t("Kultr isn't connected to your server's files."))
  const backup = await b.addBackup({ profileId, songId: song.id, title: song.title, artist: song.artist, remotePath: target.path, local: false, extension }, original)
  let answer: { unsure: string | null }
  try {
    answer = await b.replace(target.session.id, target.path, edited, onProgress)
  } catch (err) {
    // The original is in its place on the server, so the copy can go.
    await b.removeBackup(backup.id).catch(() => null)
    throw err
  }
  useEditing.getState().bump()
  // Nobody knows how it ended: the copy may be the only original left, so it stays.
  if (answer.unsure) throw new EditError(answer.unsure)
}

/**
 * Tells Navidrome (or the library on this computer) that files changed, and
 * drops what is out of date: once for a whole album, not once per song.
 */
export function afterSave(songs: Song[], options: { local: boolean; soundChanged: boolean }): void {
  const ids = songs.map((song) => song.id)
  if (options.soundChanged) void deleteAnalyses(ids).catch(() => null)
  if (options.local) {
    void useSync.getState().run('check')
    return
  }
  const offline = useOffline.getState()
  const downloaded = songs.filter((song) => offline.ids.has(song.id))
  void (async () => {
    if (downloaded.length) await offline.remove(downloaded.map((song) => song.id)).catch(() => null)
    await maybeClient()?.startScan(false).catch(() => null)
    // Give Navidrome a moment to read the files, then bring the library up to date.
    await new Promise((resolve) => setTimeout(resolve, 8000))
    await useSync.getState().run('check')
    const client = maybeClient()
    if (!client || !downloaded.length) return
    const fresh: Song[] = []
    for (const song of downloaded) {
      const again = await client.getSong(song.id).catch(() => undefined)
      if (again) fresh.push(again)
    }
    if (fresh.length) await useOffline.getState().download(fresh, fresh.length === 1 ? fresh[0].title : fresh[0].album ?? fresh[0].title)
  })()
}

// --------------------------------------------------------------- backups --

export async function listBackups(): Promise<EditBackup[]> {
  return editingBridge()?.backups() ?? []
}

export async function removeBackup(backup: EditBackup): Promise<void> {
  await bridge().removeBackup(backup.id)
  useEditing.getState().bump()
}

/** Puts a backup back where it came from, and forgets it. */
export async function restoreBackup(backup: EditBackup): Promise<void> {
  const b = bridge()
  const bytes = await b.readBackup(backup.id)
  const song = { id: backup.songId, title: backup.title } as Song
  if (backup.local) {
    if (!backup.root || !backup.rel) throw new EditError(t('The backup file is gone.'))
    await b.replaceLocal(backup.root, backup.rel, bytes)
    await b.removeBackup(backup.id)
    useEditing.getState().bump()
    afterSave([song], { local: true, soundChanged: true })
    return
  }
  if (backup.profileId !== useAuth.getState().activeId) throw new EditError(t('Switch to the server this song is on to put it back.'))
  const session = await openFiles()
  try {
    const { unsure } = await b.replace(session.id, backup.remotePath, bytes)
    if (unsure) throw new EditError(unsure)
  } finally {
    await session.close()
  }
  await b.removeBackup(backup.id)
  useEditing.getState().bump()
  afterSave([song], { local: false, soundChanged: true })
}
