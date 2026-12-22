// Who may ask the main process for something: Kultr's own page, in its own
// window, and nothing else. The page can't leave its address (main.cjs sees
// to that); this is the second lock on the same door.

const { ipcMain } = require('electron')

let origin = null

/** Set once the local server is up; nothing is answered before that. */
function setOrigin(value) {
  origin = value
}

/** Whether `url` is a page of Kultr. Compared as an origin: http://127.0.0.1:41814.evil.example is not. */
function isOwnPage(url) {
  try {
    return origin !== null && new URL(url).origin === origin
  } catch {
    return false
  }
}

/** Whether a message came from Kultr's page itself, not from a frame inside it. */
const fromApp = (event) => Boolean(event.senderFrame) && event.senderFrame === event.sender.mainFrame && isOwnPage(event.senderFrame.url)

/** `ipcMain.handle`, for Kultr's own page only. */
function handleOwn(channel, work) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error('Not allowed')
    return work(event, ...args)
  })
}

module.exports = { setOrigin, isOwnPage, fromApp, handleOwn }
