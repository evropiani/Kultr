// The computer's own volume, for another device that plays music here
// (Konnekt). Electron has no way to it, so it goes through what the system
// brings along: a little helper on Windows (windows/volume.cs), and on Linux
// the command of whatever runs the sound there: pactl (PulseAudio, and
// PipeWire that stands in for it), wpctl (PipeWire) or amixer (ALSA).

const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const LOOK_EVERY_MS = 2_000
const ANSWER_MS = 3_000

const percent = (value) => Math.max(0, Math.min(100, Math.round(value)))

// ------------------------------------------------------------------- Linux --

/** What a command prints, or null when it isn't there or doesn't work. */
const run = (command, args) =>
  new Promise((resolve) => {
    // Inside the Flatpak, PipeWire lets a program look at the volume but not
    // change it, unless it says that this is what it is for.
    const env = { ...process.env, LC_ALL: 'C', PULSE_PROP: 'media.category=Manager' }
    execFile(command, args, { env, timeout: ANSWER_MS, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout))
  })

const SOUND = [
  {
    async get() {
      const [volume, mute] = await Promise.all([run('pactl', ['get-sink-volume', '@DEFAULT_SINK@']), run('pactl', ['get-sink-mute', '@DEFAULT_SINK@'])])
      const found = /(\d+)%/.exec(volume ?? '')
      return found ? (/yes/i.test(mute ?? '') ? 0 : percent(Number(found[1]))) : null
    },
    async set(value) {
      await run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', `${value}%`])
      if (value > 0) await run('pactl', ['set-sink-mute', '@DEFAULT_SINK@', '0'])
    },
    /** Says when something about the outputs changed, so nobody has to keep looking. */
    follow: ['pactl', ['subscribe'], /on (sink|server)\b/],
  },
  {
    async get() {
      const found = /Volume:\s*([\d.]+)(.*)/.exec((await run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'])) ?? '')
      return found ? (/MUTED/.test(found[2]) ? 0 : percent(Number(found[1]) * 100)) : null
    },
    async set(value) {
      await run('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', (value / 100).toFixed(2)])
      if (value > 0) await run('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', '0'])
    },
  },
  {
    async get() {
      const found = /\[(\d+)%\](?:.*\[(on|off)\])?/.exec((await run('amixer', ['sget', 'Master'])) ?? '')
      return found ? (found[2] === 'off' ? 0 : percent(Number(found[1]))) : null
    },
    async set(value) {
      await run('amixer', ['sset', 'Master', `${value}%`, value > 0 ? 'unmute' : 'mute'])
    },
  },
]

class LinuxVolume {
  constructor(changed) {
    this.changed = changed
    this.sound = null
    this.timer = null
    this.follower = null
    this.on = false
  }

  async start() {
    this.on = true
    for (const sound of SOUND) {
      const now = await sound.get()
      if (!this.on) return
      if (now === null) continue
      this.sound = sound
      this.changed(now)
      this.follow()
      return
    }
    this.changed(null)
  }

  follow() {
    const look = async () => {
      const now = await this.sound?.get()
      if (this.on && now !== undefined) this.changed(now)
    }
    const often = () => {
      if (this.on) this.timer ??= setInterval(look, LOOK_EVERY_MS)
    }
    if (!this.sound.follow) return often()
    const [command, args, about] = this.sound.follow
    const follower = spawn(command, args, { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] })
    this.follower = follower
    let soon = null
    follower.stdout.on('data', (data) => {
      if (!about.test(String(data))) return
      clearTimeout(soon)
      soon = setTimeout(look, 80)
    })
    follower.on('error', often)
    follower.on('exit', often)
  }

  async set(value) {
    if (!this.sound) return null
    await this.sound.set(value)
    const now = await this.sound.get()
    // Some systems only let the person change it: then it is still what it was.
    if (now === null || Math.abs(now - value) > 3) return null
    this.changed(now)
    return now
  }

  stop() {
    this.on = false
    clearInterval(this.timer)
    this.timer = null
    this.follower?.kill()
    this.follower = null
    this.sound = null
  }
}

// ----------------------------------------------------------------- Windows --

const HELPER = 'kultr-volume.exe'

class WindowsVolume {
  constructor(changed, resources) {
    this.changed = changed
    this.file = [path.join(resources ?? '', HELPER), path.join(__dirname, 'native', HELPER)].find((file) => fs.existsSync(file))
    this.helper = null
    this.waiting = []
  }

  async start() {
    if (this.helper) return
    if (!this.file) return this.changed(null)
    const helper = spawn(this.file, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    this.helper = helper
    let rest = ''
    helper.stdout.on('data', (data) => {
      const lines = (rest + data).split(/\r?\n/)
      rest = lines.pop()
      for (const line of lines) {
        const now = /^\d+$/.test(line) ? percent(Number(line)) : null
        this.changed(now)
        this.waiting.splice(0).forEach((answer) => answer(now))
      }
    })
    helper.stdin.on('error', () => {})
    const over = () => {
      if (this.helper !== helper) return
      this.helper = null
      this.changed(null)
      this.waiting.splice(0).forEach((answer) => answer(null))
    }
    helper.on('error', over)
    helper.on('exit', over)
  }

  set(value) {
    if (!this.helper) return Promise.resolve(null)
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), ANSWER_MS)
      this.waiting.push((now) => {
        clearTimeout(timer)
        resolve(now)
      })
      this.helper.stdin.write(`set ${value}\n`)
    })
  }

  stop() {
    const helper = this.helper
    this.helper = null
    helper?.stdin.end()
    helper?.kill()
  }
}

/** Follows and sets the volume; `changed` hears what it is, null where Kultr can't get at it. */
function systemVolume(changed, { platform = process.platform, resources = process.resourcesPath } = {}) {
  if (platform === 'win32') return new WindowsVolume(changed, resources)
  if (platform === 'linux') return new LinuxVolume(changed)
  return { start: async () => changed(null), set: async () => null, stop() {} }
}

/** The page's side of it. `window` gives the window, or null while there is none. */
function setupVolume(window) {
  const { app, ipcMain } = require('electron')
  const { fromApp, handleOwn } = require('./guard.cjs')
  let last = null
  let on = false
  const tell = () => window()?.webContents.send('kultr:volume', last)
  const volume = systemVolume((now) => {
    if (now === last) return
    last = now
    tell()
  })
  ipcMain.on('kultr:volume-watch', (event, wanted) => {
    if (!fromApp(event)) return
    // A page that was loaded again asks again.
    if (wanted && on) return tell()
    if (Boolean(wanted) === on) return
    on = Boolean(wanted)
    if (on) return void volume.start()
    volume.stop()
    last = null
  })
  handleOwn('kultr:volume-set', (_event, value) => (on && Number.isFinite(value) ? volume.set(percent(value)) : null))
  app.on('will-quit', () => volume.stop())
}

module.exports = { setupVolume, systemVolume }
