import { getMeta, setMeta } from '@/db'
import type { Song } from '@/api/types'
import { desktop } from '@/local/folders'

/**
 * Downloading to a real folder on disk.
 *
 * A web page cannot write to an arbitrary path — it can only write where the
 * person has explicitly pointed it, through the File System Access API. So
 * "choose a download path" means "pick a folder once"; the browser then hands
 * us a handle we can keep, and Kultr writes into that folder from then on.
 *
 * The handle survives reloads because it is stored in IndexedDB, but the
 * *permission* may not, so it is re-checked (and if necessary re-requested,
 * which needs a user gesture) before every batch.
 *
 * The desktop app has its own bridge instead: Kultr's own folder, made inside
 * the music folder, or one the person picks.
 *
 * Chromium browsers support this. Firefox and Safari do not, and there fall
 * back to storing audio inside the browser, which works everywhere but is not
 * a folder you can browse.
 */

// Minimal shapes — these are not in TypeScript's DOM library yet.
type PermissionMode = { mode?: 'read' | 'readwrite' }

export interface DirectoryHandle {
  kind: 'directory'
  name: string
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>
  queryPermission?(options?: PermissionMode): Promise<PermissionState>
  requestPermission?(options?: PermissionMode): Promise<PermissionState>
  values(): AsyncIterableIterator<DirectoryHandle | FileHandle>
}

export interface FileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{
    write(data: Blob | BufferSource | string): Promise<void>
    close(): Promise<void>
    abort?(): Promise<void>
  }>
}

const HANDLE_KEY = 'offlineFolderHandle'

interface PickerWindow {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite'
    startIn?: string
    id?: string
  }) => Promise<DirectoryHandle>
}

/** A download folder of the desktop app, as it is stored: where it is, not a handle to it. */
interface DesktopFolder {
  kind: 'desktop'
  path: string
  name: string
}

/** The same folder with the shape of the browser's own handle, so nothing else has to know. */
function desktopHandle({ path, name }: DesktopFolder): DirectoryHandle | null {
  const bridge = desktop()
  const files = bridge?.downloads
  if (!bridge || !files) return null
  return {
    kind: 'directory',
    name,
    getFileHandle: async (file) => ({
      kind: 'file',
      name: file,
      async getFile() {
        const response = await fetch(bridge.fileUrl(path, file))
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const blob = await response.blob()
        return new File([blob], file, { type: blob.type })
      },
      async createWritable() {
        const parts: BlobPart[] = []
        return {
          write: async (data) => void parts.push(data),
          close: async () => files.write(path, file, await new Blob(parts).arrayBuffer()),
        }
      },
    }),
    removeEntry: (file) => files.remove(path, file),
    // Nothing to ask for, but the folder can be gone: a drive that isn't plugged in.
    queryPermission: () => files.list(path).then(() => 'granted' as const, () => 'denied' as const),
    requestPermission: () => files.list(path).then(() => 'granted' as const, () => 'denied' as const),
    async *values() {
      for (const file of await files.list(path)) yield await this.getFileHandle(file)
    },
  }
}

/** Whether this browser can write to a folder the person chooses. */
export function supportsFolderDownloads(): boolean {
  if (desktop()?.downloads) return true
  return typeof (window as unknown as PickerWindow).showDirectoryPicker === 'function'
}

/** Ask the person for a folder. Must be called from a user gesture. */
export async function pickDownloadFolder(): Promise<DirectoryHandle | null> {
  const files = desktop()?.downloads
  if (files) {
    const picked = await files.pick()
    if (!picked) return null
    const folder: DesktopFolder = { kind: 'desktop', path: picked.path, name: picked.name }
    await setMeta(HANDLE_KEY, folder)
    return desktopHandle(folder)
  }
  const picker = (window as unknown as PickerWindow).showDirectoryPicker
  if (!picker) return null
  try {
    const handle = await picker({ mode: 'readwrite', id: 'kultr-music' })
    await setMeta(HANDLE_KEY, handle)
    return handle
  } catch (err) {
    // The person cancelled the dialog; not an error worth reporting.
    if ((err as Error)?.name === 'AbortError') return null
    throw err
  }
}

/** Whether Kultr can make a folder for downloads by itself (the desktop app). */
export const makesOwnFolder = (): boolean => Boolean(desktop()?.downloads)

/** Send downloads to Kultr's own folder, made when it isn't there. Null in a browser, which can't make one. */
export async function ownDownloadFolder(): Promise<DirectoryHandle | null> {
  const files = desktop()?.downloads
  if (!files) return null
  const own = await files.own()
  const folder: DesktopFolder = { kind: 'desktop', path: own.path, name: own.name }
  await setMeta(HANDLE_KEY, folder)
  return desktopHandle(folder)
}

export async function getStoredFolder(): Promise<DirectoryHandle | null> {
  const kept = await getMeta<DirectoryHandle | DesktopFolder | null>(HANDLE_KEY, null)
  return kept?.kind === 'desktop' ? desktopHandle(kept) : (kept ?? null)
}

export async function clearDownloadFolder(): Promise<void> {
  await setMeta(HANDLE_KEY, null)
}

/**
 * Confirm we may still write to the folder.
 *
 * `request` re-prompts, which only works inside a user gesture — so call it
 * from a click, not from the middle of a background download.
 */
export async function ensureFolderPermission(
  handle: DirectoryHandle,
  request = false,
): Promise<boolean> {
  try {
    const current = (await handle.queryPermission?.({ mode: 'readwrite' })) ?? 'granted'
    if (current === 'granted') return true
    if (!request) return false
    const asked = (await handle.requestPermission?.({ mode: 'readwrite' })) ?? 'denied'
    return asked === 'granted'
  } catch {
    return false
  }
}

/** Characters that are unsafe in a file name on at least one common platform. */
function safe(part: string): string {
  return (part || 'Unknown')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

/**
 * A stable, readable file name for a track.
 *
 * The song id is appended so two tracks that would otherwise collide (same
 * artist, album and title across different releases) cannot overwrite each
 * other, and so a file can be found again from the id alone.
 */
export function fileNameFor(song: Song, extension?: string): string {
  const ext = (extension || song.suffix || 'mp3').replace(/^\./, '')
  const track = song.track ? String(song.track).padStart(2, '0') + ' ' : ''
  const end = ` [${song.id}].${ext}`
  const name = `${safe(song.artist ?? 'Unknown Artist')} - ${safe(song.album ?? 'Unknown Album')} - ${track}${safe(song.title)}`
  return fit(name, 255 - bytesOf(end)) + end
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

/** Cut to what a file name can hold, which is counted in bytes: an Arabic letter takes two, a Japanese one three. */
function fit(name: string, room: number): string {
  if (bytesOf(name) <= room) return name
  const letters = [...name]
  while (letters.length && bytesOf(letters.join('')) > room) letters.pop()
  return letters.join('').trim()
}

export async function writeToFolder(
  handle: DirectoryHandle,
  name: string,
  blob: Blob,
): Promise<void> {
  const file = await handle.getFileHandle(name, { create: true })
  const writable = await file.createWritable()
  try {
    await writable.write(blob)
  } catch (err) {
    // Closing would put the half-written file in place; leave it out instead.
    await writable.abort?.().catch(() => {})
    throw err
  }
  await writable.close()
}

export async function readFromFolder(
  handle: DirectoryHandle,
  name: string,
): Promise<File | null> {
  try {
    const file = await handle.getFileHandle(name)
    return await file.getFile()
  } catch {
    return null
  }
}

/** Deletes a file from the folder. True when it is gone, also when it was gone already. */
export async function deleteFromFolder(handle: DirectoryHandle, name: string): Promise<boolean> {
  try {
    await handle.removeEntry(name)
    return true
  } catch (err) {
    return (err as Error)?.name === 'NotFoundError'
  }
}

/** Every file name currently in the folder, for reconciling what is downloaded. */
export async function listFolder(handle: DirectoryHandle): Promise<Set<string>> {
  const names = new Set<string>()
  try {
    for await (const entry of handle.values()) {
      if (entry.kind === 'file') names.add(entry.name)
    }
  } catch {
    /* permission withdrawn */
  }
  return names
}
