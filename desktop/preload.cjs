// The small bridge the desktop app adds to the page: choosing music folders
// and reading them, the folder downloads go to, and saving edited songs (to the server's files or a music
// folder), and the computer's volume, through the main process. Nothing else of Node or Electron is
// reachable from the page.

const { contextBridge, ipcRenderer } = require('electron')

const info = ipcRenderer.sendSync('kultr:info') ?? {}

/** Calls the main process; its own messages come back as they are, not wrapped by Electron. */
const call = async (channel, ...args) => {
  const answer = await ipcRenderer.invoke(channel, ...args)
  if (!answer?.ok) throw new Error(answer?.error || 'Something went wrong.')
  return answer.value
}

const progressListeners = new Map()
ipcRenderer.on('kultr:edit-progress', (_event, job, fraction) => progressListeners.get(job)?.(fraction))
let volumeListener = null
ipcRenderer.on('kultr:volume', (_event, volume) => volumeListener?.(volume))
const base = `http://127.0.0.1:${info.port}`

contextBridge.exposeInMainWorld('kultrDesktop', {
  version: info.version,
  platform: info.platform,
  hostname: info.hostname,
  pickFolder: () => ipcRenderer.invoke('kultr:pick-folder'),
  forgetFolder: (root) => ipcRenderer.invoke('kultr:forget-folder', root),
  listFiles: (root, extensions) => ipcRenderer.invoke('kultr:list-files', root, extensions),
  fileUrl: (root, rel) =>
    `${base}/__kultr/file?token=${info.token}&root=${encodeURIComponent(root)}&rel=${encodeURIComponent(rel)}`,
  downloads: {
    own: () => call('kultr:downloads-own'),
    pick: () => call('kultr:downloads-pick'),
    check: (root) => call('kultr:downloads-check', root),
    list: (root) => call('kultr:downloads-list', root),
    move: (root, from, to) => call('kultr:downloads-move', root, from, to),
    write: (root, name, bytes) => call('kultr:downloads-write', root, name, bytes),
    remove: (root, name) => call('kultr:downloads-remove', root, name),
  },
  openExternal: (url) => ipcRenderer.invoke('kultr:open-external', url),
  volume: {
    watch: (on) => ipcRenderer.send('kultr:volume-watch', Boolean(on)),
    set: (volume) => ipcRenderer.invoke('kultr:volume-set', volume),
    onChange: (listener) => (volumeListener = listener),
  },
  editing: {
    connection: (profileId) => call('kultr:edit-connection', profileId),
    saveConnection: (profileId, draft, password) => call('kultr:edit-connection-save', profileId, draft, password),
    forgetConnection: (profileId) => call('kultr:edit-connection-forget', profileId),
    forgetHostKey: (profileId) => call('kultr:edit-connection-forget-key', profileId),
    learn: (profileId, serverPrefix, remotePrefix) => call('kultr:edit-connection-learn', profileId, serverPrefix, remotePrefix),
    open: (profileId) => call('kultr:edit-open', profileId),
    size: (session, path) => call('kultr:edit-size', session, path),
    replace: async (session, path, bytes, onProgress) => {
      const job = `${Date.now()}-${Math.random()}`
      if (onProgress) progressListeners.set(job, onProgress)
      try {
        return await call('kultr:edit-replace', session, path, bytes, job)
      } finally {
        progressListeners.delete(job)
      }
    },
    close: (session) => call('kultr:edit-close', session),
    navidromeLocation: (serverUrl, username, password, songId) => call('kultr:navidrome-location', serverUrl, username, password, songId),
    replaceLocal: (root, rel, bytes) => call('kultr:local-replace', root, rel, bytes),
    addBackup: (info, bytes) => call('kultr:backup-add', info, bytes),
    backups: () => call('kultr:backup-list'),
    readBackup: (id) => call('kultr:backup-read', id),
    removeBackup: (id) => call('kultr:backup-remove', id),
  },
})
