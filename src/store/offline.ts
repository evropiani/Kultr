import { create } from 'zustand'
import type { Song } from '@/api/types'
import { offlineIdSet, offlineUsage } from '@/db'
import {
  ownDownloadFolder,
  pickDownloadFolder,
  supportsFolderDownloads,
  getStoredFolder,
  ensureFolderPermission,
} from '@/lib/filesystem'
import {
  arrangeDownloads,
  downloadForOfflineBatch,
  NoFolderChosenError,
  pendingDownloads,
  removeOfflineBatch,
  type OfflineProgress,
  type SongDownload,
} from '@/sync/offline'
import { settings } from './settings'
import { useToast } from './ui'
import { isLocalId } from '@/local/files'
import { t } from '@/i18n'

interface OfflineState {
  running: boolean
  progress: OfflineProgress | null
  /** Every song of the running download, or of the last one if songs failed in it. In the order they are fetched. */
  downloads: Map<string, SongDownload>
  /** Goes up when a song starts, ends or fails, but not with every bit of it that arrives. */
  turn: number
  /** Ids of every track that has audio stored, for tick marks in lists. */
  ids: Set<string>
  usage: { count: number; bytes: number }
  controller: AbortController | null
  /** Songs waiting on the "where should downloads go?" prompt. */
  pending: Song[] | null

  refresh: () => Promise<void>
  download: (songs: Song[], label?: string) => Promise<void>
  remove: (songIds: string[]) => Promise<void>
  cancel: () => void
  /** Take the songs that failed off the page. */
  clearDownloads: () => void
  /** Downloads from older versions move into album folders. */
  arrange: () => Promise<void>
  /** `own` is the folder Kultr makes itself, in the desktop app. */
  chooseDestination: (destination: 'browser' | 'folder' | 'own') => Promise<void>
  dismissPrompt: () => void
}

export const useOffline = create<OfflineState>((set, get) => ({
  running: false,
  progress: null,
  downloads: new Map(),
  turn: 0,
  ids: new Set(),
  usage: { count: 0, bytes: 0 },
  controller: null,
  pending: null,

  async refresh() {
    const [ids, usage] = await Promise.all([offlineIdSet(), offlineUsage()])
    set({ ids, usage })
  },

  async download(songs, label) {
    // Music on this computer is already here; there is nothing to download.
    const remote = songs.filter((song) => !isLocalId(song.id))
    if (songs.length && !remote.length) {
      useToast.getState().show(t("That music is already on this computer, so it plays offline as it is."), 'info')
      return
    }
    songs = remote
    if (!songs.length) return
    if (get().running) {
      useToast.getState().show(t("A download is already running."), 'warning')
      return
    }

    const config = settings()

    // First time anyone downloads, ask where it should go — but only where
    // there is a real choice to make.
    if (!config.offlineDestinationChosen && supportsFolderDownloads()) {
      set({ pending: songs })
      return
    }

    // A folder destination whose handle has gone (cleared, or permission
    // withdrawn) needs re-picking, and the picker needs this click's gesture.
    // Kultr's own folder is simply made again.
    if (config.offlineDestination === 'folder') {
      const handle = await getStoredFolder()
      if (!handle || !(await ensureFolderPermission(handle, true))) {
        let picked
        try {
          picked = config.offlineOwnFolder ? await ownDownloadFolder() : await pickDownloadFolder()
        } catch (err) {
          useToast.getState().show(t("Could not open that folder: %@", err instanceof Error ? err.message : String(err)), 'error')
          return
        }
        if (!picked) {
          useToast
            .getState()
            .show(t("No folder chosen, so nothing was downloaded. Pick one in Settings → Offline."), 'warning')
          return
        }
        config.merge({ offlineFolderName: picked.name })
      }
    }

    const controller = new AbortController()
    set({ running: true, controller, progress: null, downloads: new Map(), turn: 0 })

    try {
      const summary = await downloadForOfflineBatch(songs, {
        signal: controller.signal,
        onProgress: (progress) => set({ progress }),
        onQueue: (queue) =>
          set({ downloads: new Map(queue.map((song) => [song.id, { song, state: 'waiting', received: 0, total: song.size ?? 0 }])), turn: 1 }),
        onSong: (id, change) =>
          set(({ downloads, turn }) => {
            const before = downloads.get(id)
            if (!before) return {}
            return {
              downloads: new Map(downloads).set(id, { ...before, ...change }),
              turn: change.state && change.state !== before.state ? turn + 1 : turn,
            }
          }),
      })
      await get().refresh()

      const where = summary.destination === 'folder' ? settings().offlineFolderName || 'your folder' : 'this browser'
      if (summary.cancelled) {
        useToast
          .getState()
          .show(t("Stopped after %@ of %@ track(s).", summary.downloaded, summary.total), 'info')
      } else if (summary.downloaded === 0 && summary.failed === 0) {
        useToast
          .getState()
          .show(
            label ? t("%@ is already fully downloaded.", label) : t("Everything was already downloaded."),
            'success',
          )
      } else {
        const parts = [`Downloaded ${summary.downloaded} track(s) to ${where}`]
        if (summary.skipped) parts.push(`${summary.skipped} already had files`)
        if (summary.failed) parts.push(`${summary.failed} failed`)
        useToast.getState().show(parts.join(' · '), summary.failed ? 'warning' : 'success')
      }
      if (summary.errors.length) console.warn('[kultr] offline sync errors', summary.errors)
    } catch (err) {
      if (err instanceof NoFolderChosenError) {
        useToast
          .getState()
          .show(t("Choose a download folder in Settings → Offline first."), 'warning')
      } else {
        useToast
          .getState()
          .show(err instanceof Error ? err.message : String(err), 'error')
      }
    } finally {
      // What failed stays on the page, with why. The rest is in the list of downloads now.
      const failed = [...get().downloads].filter(([, one]) => one.state === 'failed')
      set({ running: false, controller: null, downloads: new Map(failed), turn: get().turn + 1 })
    }
  },

  async remove(songIds) {
    if (!songIds.length) return
    const { removed, kept } = await removeOfflineBatch(songIds)
    await get().refresh()
    if (kept) {
      useToast
        .getState()
        .show(t("%@ download(s) could not be deleted: Kultr can't change your download folder right now. Choose it again in Settings → Offline.", kept), 'warning')
      return
    }
    useToast
      .getState()
      .show(removed ? t("Removed %@ track(s) from offline storage.", removed) : t("Nothing to remove."), 'info')
  },

  cancel() {
    // The batch reports for itself once its last request has ended.
    get().controller?.abort()
  },

  clearDownloads() {
    set({ downloads: new Map(), turn: get().turn + 1 })
  },

  arrange: () => arrangeDownloads(),

  async chooseDestination(destination) {
    const songs = get().pending
    const config = settings()

    if (destination !== 'browser') {
      // Still inside the click that answered the prompt, so the picker opens.
      let picked
      try {
        picked = destination === 'own' ? await ownDownloadFolder() : await pickDownloadFolder()
      } catch (err) {
        useToast.getState().show(t("Could not open that folder: %@", err instanceof Error ? err.message : String(err)), 'error')
      }
      if (!picked) return
      config.merge({
        offlineDestination: 'folder',
        offlineFolderName: picked.name,
        offlineOwnFolder: destination === 'own',
        offlineDestinationChosen: true,
      })
    } else {
      config.merge({ offlineDestination: 'browser', offlineDestinationChosen: true })
    }

    set({ pending: null })
    if (songs?.length) await get().download(songs)
  },

  dismissPrompt() {
    set({ pending: null })
  },
}))

/** How many of these are not downloaded yet — used to label buttons. */
export async function countPending(songs: Song[]): Promise<number> {
  return (await pendingDownloads(songs)).length
}
