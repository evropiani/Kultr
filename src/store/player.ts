import { create } from 'zustand'
import { isForeign, type Song } from '@/api/types'
import { maybeClient } from '@/api/subsonic'
import { addHistory, getAlbum, getAnalysis, patchAlbum, patchSong, songIdsPlayedSince } from '@/db'
import { flushPendingScrobbles, sendPlay } from '@/sync/listening'
import { engine, type EngineMode, type PlaybackState } from '@/audio/engine'
import { analyseTrack, type TrackAnalysis } from '@/audio/analysis'
import { planTransition, type TransitionPlan } from '@/audio/injekt'
import { karouselNext } from '@/audio/karouselMusic'
import { calmestFirst as orderCalmestFirst, needsAnalysis, stationName, stationPicks, type Station } from '@/audio/stations'
import { stationPool } from '@/lib/stationLibrary'
import type { RepeatMode } from '@/lib/queue'
import { addToUnshuffled, nextIndex, positionOf, sessionWindow } from '@/lib/queue'
import { settings, useSettings } from './settings'
import { useAuth } from './auth'
import { useToast } from './ui'
import { remote } from '@/connect/remote'
import { useCovers, visitCover } from '@/connect/covers'
import { t } from '@/i18n'

export type { RepeatMode } from '@/lib/queue'

/** The shuffle button's three states. Karousel keeps shuffle as it was. */
export type ShuffleMode = 'off' | 'shuffle' | 'karousel'

export function shuffleModeOf(shuffle: boolean, karousel: boolean): ShuffleMode {
  return karousel ? 'karousel' : shuffle ? 'shuffle' : 'off'
}

const SESSION_KEY = 'kultr.session.queue'

interface SavedSession {
  queue: Song[]
  index: number
  position: number
  source: string
}

export interface PlayerState {
  queue: Song[]
  /** Queue order before shuffling, so shuffle can be undone. */
  unshuffled: Song[] | null
  index: number
  playback: PlaybackState
  currentTime: number
  duration: number
  shuffle: boolean
  repeat: RepeatMode
  source: string
  engineMode: EngineMode
  transition: { plan: TransitionPlan; song: Song } | null
  /**
   * The most recent transition plan, together with the track it was built
   * *from*. The pairing matters: a plan's positions are in that track's
   * timeline, so drawing a stale one against a different track puts the
   * overlap marker somewhere meaningless — usually past the end of the bar.
   */
  lastPlan: { plan: TransitionPlan; fromId: string } | null
  /** The plan for the track playing right now, or null if there isn't one. */
  currentPlan: () => TransitionPlan | null
  sleepTimerEndsAt: number | null
  sleepTimerAfterTrack: boolean
  ready: boolean
  /** The station playing: Karousel keeps to its rules instead of looking for similar music. */
  station: Station | null

  current: () => Song | null
  peekNext: () => Song | null

  playNow: (songs: Song[], startIndex?: number, source?: string) => Promise<void>
  playSong: (song: Song, source?: string) => Promise<void>
  toggle: () => Promise<void>
  next: (manual?: boolean) => Promise<void>
  previous: () => Promise<void>
  seek: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  setShuffle: (shuffle: boolean) => void
  /** The shuffle button: off → shuffle → Karousel → off. Returns the new mode. */
  cycleShuffle: () => ShuffleMode
  cycleRepeat: () => void
  jumpTo: (index: number) => Promise<void>

  enqueue: (songs: Song[], position?: 'next' | 'end') => void
  removeAt: (index: number) => void
  move: (from: number, to: number) => void
  clearQueue: () => void

  setSleepTimer: (minutes: number | null, afterTrack?: boolean) => void
  /** Start a station: a track that fits, then a mix that keeps to its rules. False when nothing fits yet. */
  playStation: (station: Station) => Promise<boolean>
  /** Turn to another station while one plays: what the old one lined up goes, and the new one mixes in. */
  switchStation: (station: Station) => Promise<void>
  /** End the station; the music plays on to the end of the queue as usual. */
  endStation: () => void
  /** Mix into the next track now, as InjeKt would at the end of this one. False when there is none. */
  mixNow: () => Promise<boolean>
  /** Take over a queue exactly as it was playing on another device (Konnekt). */
  takeOver: (queue: { songs: Song[]; index: number; position: number; play: boolean; source: string; repeat: RepeatMode }) => Promise<void>
  /** A visit is over (Konnekt): its songs leave the queue, and stop if one of them plays. */
  dropVisit: (visit: string) => void
  restoreSession: () => Promise<void>
  init: () => void
}

/**
 * Where playback is, in seconds: this device's own, or, while Kultr is the
 * remote control for another device, that one's.
 */
export const playbackTime = (): number => remote.player?.time() ?? engine.currentTime

let scrobbledFor: string | null = null
let nowPlayingFor: string | null = null
let listenedSeconds = 0
let lastTickAt = 0
/** Position in the track at the previous tick, or null right after a seek or a new track. */
let lastMediaTime: number | null = null
let saveTimer = 0
let timeThrottle = 0
/** The queue ran out and playback stopped there, rather than being paused. */
let ranOut = false
/** A saved session is being put back; it is already saved, position and all. */
let restoring = false

/**
 * Save the queue and position a moment from now. What is saved is the state
 * at that moment, not when this was asked, so a burst of changes is one write
 * and the last of them is the one kept.
 */
function persistSession(): void {
  if (saveTimer) return
  saveTimer = window.setTimeout(() => {
    saveTimer = 0
    // While another device plays, the queue shown is that device's.
    if (restoring || remote.player) return
    const state = usePlayer.getState()
    try {
      // A visitor's music is gone by the next time.
      if (state.queue.some((song) => song.kultrVisit)) return
      const payload: SavedSession = {
        ...sessionWindow(state.queue, state.index),
        position: engine.currentTime,
        source: state.source,
      }
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload))
    } catch {
      /* quota; not fatal */
    }
  }, 1500)
}

function shuffled(songs: Song[]): Song[] {
  const out = [...songs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Shuffles everything but the current track, keeping what Karousel added after what you chose. */
function shuffleWithCurrentFirst(queue: Song[], index: number): { queue: Song[]; index: number } {
  const current = queue[index]
  const rest = queue.filter((_, i) => i !== index)
  const ordered = [
    ...shuffled(rest.filter((song) => !song.kultrKarousel)),
    ...shuffled(rest.filter((song) => song.kultrKarousel)),
  ]
  return current ? { queue: [current, ...ordered], index: 0 } : { queue: ordered, index: 0 }
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  unshuffled: null,
  index: -1,
  playback: 'idle',
  currentTime: 0,
  duration: 0,
  shuffle: false,
  repeat: 'off',
  source: '',
  engineMode: 'element',
  transition: null,
  lastPlan: null,
  sleepTimerEndsAt: null,
  sleepTimerAfterTrack: false,
  ready: false,
  station: null,

  currentPlan() {
    const { lastPlan } = get()
    if (!lastPlan || remote.player) return null
    return lastPlan.fromId && lastPlan.fromId === get().current()?.id ? lastPlan.plan : null
  },

  current() {
    const { queue, index } = get()
    return queue[index] ?? null
  },

  peekNext() {
    const next = nextIndex(get())
    return next === null ? null : get().queue[next] ?? null
  },

  init() {
    if (get().ready) return
    set({ ready: true })

    engine.attach({
      onState: (playback) => {
        if (remote.player) return
        set({ playback })
        updateMediaSessionState(playback)
      },
      onTime: (currentTime, duration) => {
        if (remote.player) return
        const now = performance.now()
        trackListening(currentTime, duration)
        if (now - timeThrottle < 240) return
        timeThrottle = now
        set({ currentTime, duration })
        persistSession()
        updatePositionState(currentTime, duration)
        checkSleepTimer()
      },
      onAdvance: (reason) => {
        if (reason === 'transition') {
          // The engine already swapped decks; move the pointer to match.
          const state = get()
          set({ index: nextIndex(state) ?? state.index, currentTime: 0 })
          onTrackStarted(get())
        } else {
          void get().next(false)
        }
      },
      prepareNext: () => {
        void prepareNextTransition()
      },
      onTransitionStart: (plan, song) => {
        set({ transition: { plan, song }, lastPlan: { plan, fromId: get().current()?.id ?? '' } })
      },
      onTransitionEnd: () => set({ transition: null }),
      onError: (message) => useToast.getState().show(message, 'error'),
      onModeChange: (mode, reason) => {
        set({ engineMode: mode })
        useToast.getState().show(reason, 'warning', 12000)
      },
    })

    engine.init()
    set({ engineMode: engine.mode })
    setupMediaSession(get)

    // Queue edits are saved too, not only while a track plays: added while
    // paused, Karousel's songs (or yours) would otherwise be gone on a reload.
    usePlayer.subscribe((state, previous) => {
      if (state.queue !== previous.queue || state.index !== previous.index) persistSession()
    })

    // A visitor's cover comes later than the song.
    useCovers.subscribe(() => {
      const song = get().current()
      if (song?.kultrVisit && !remote.player) setMediaSessionMetadata(song)
    })

    // Keep the engine in step with settings changes.
    useSettings.subscribe((state, previous) => {
      if (state.volume !== previous.volume || state.muted !== previous.muted) {
        engine.setVolume(state.muted ? 0 : state.volume)
      }
      if (
        state.eqEnabled !== previous.eqEnabled ||
        state.eqGains !== previous.eqGains ||
        state.eqPreamp !== previous.eqPreamp
      ) {
        engine.applyEq()
      }
      if (
        state.replayGainMode !== previous.replayGainMode ||
        state.replayGainPreamp !== previous.replayGainPreamp
      ) {
        engine.refreshGains()
      }
      if (
        state.crossfadeEnabled !== previous.crossfadeEnabled ||
        state.crossfadeSeconds !== previous.crossfadeSeconds ||
        state.injektEnabled !== previous.injektEnabled
      ) {
        // A pending plan was built with the old settings; rebuild it.
        engine.clearPendingTransition()
      }
      if (state.injektAutoQueue !== previous.injektAutoQueue) onKarouselChanged(state.injektAutoQueue)
    })
  },

  async playNow(songs, startIndex = 0, source = '') {
    if (!songs.length) return
    if (remote.player) return remote.player.start(songs, startIndex, source)
    get().init()
    // Other music: whatever station was playing ends.
    if (!startingStation && get().station) set({ station: null })
    const shuffle = get().shuffle
    let queue = [...songs]
    let index = Math.max(0, Math.min(startIndex, songs.length - 1))
    let unshuffled: Song[] | null = null
    if (shuffle) {
      unshuffled = [...songs]
      const result = shuffleWithCurrentFirst(queue, index)
      queue = result.queue
      index = result.index
    }
    set({ queue, index, unshuffled, source, transition: null })
    if (await engine.play(queue[index])) onTrackStarted(get())
  },

  async playSong(song, source = '') {
    await get().playNow([song], 0, source)
  },

  async toggle() {
    if (remote.player) return remote.player.toggle()
    get().init()
    ranOut = false
    await engine.toggle()
  },

  async next(manual = true) {
    if (remote.player) return remote.player.next()
    const state = get()
    if (!state.queue.length) return

    // Only the end of a track counts: skipping on yourself keeps the timer.
    if (!manual && state.sleepTimerAfterTrack) {
      state.setSleepTimer(null)
      engine.pause()
      useToast.getState().show(t("Sleep timer: stopped at the end of the track."), 'info')
      return
    }

    let nextIdx: number | null = null
    if (state.repeat === 'one' && !manual) nextIdx = state.index
    else if (state.index + 1 < state.queue.length) nextIdx = state.index + 1
    else if (state.repeat === 'all') nextIdx = 0

    if (nextIdx === null && state.repeat === 'off' && keepsGoing()) {
      // Karousel: the queue ran out, so add music like it and play on.
      if (await extendQueue()) nextIdx = get().index + 1 < get().queue.length ? get().index + 1 : null
    }

    if (nextIdx === null) {
      engine.pause()
      set({ playback: 'paused' })
      ranOut = true
      return
    }

    set({ index: nextIdx, transition: null })
    const song = get().queue[nextIdx]
    const fade = manual && settings().crossfadeOnSkip ? Math.min(settings().crossfadeSeconds, 2) : 0
    if (await engine.skipTo(song, { fade })) onTrackStarted(get())
  },

  async previous() {
    if (remote.player) return remote.player.previous()
    const state = get()
    if (!state.queue.length) return
    // Standard behaviour: restart the track unless we are near the beginning.
    if (engine.currentTime > 3) {
      engine.seek(0)
      return
    }
    const prevIdx =
      state.index - 1 >= 0 ? state.index - 1 : state.repeat === 'all' ? state.queue.length - 1 : 0
    set({ index: prevIdx, transition: null })
    const fade = settings().crossfadeOnSkip ? Math.min(settings().crossfadeSeconds, 2) : 0
    if (await engine.skipTo(state.queue[prevIdx], { fade })) onTrackStarted(get())
  },

  seek(seconds) {
    if (remote.player) return remote.player.seek(seconds)
    lastMediaTime = null
    engine.seek(seconds)
    set({ currentTime: seconds })
  },

  setVolume(volume) {
    if (remote.player) return remote.player.setVolume(volume)
    settings().merge({ volume, muted: volume === 0 ? settings().muted : false })
    engine.setVolume(settings().muted ? 0 : volume)
  },

  toggleMute() {
    if (remote.player) return remote.player.setVolume(remote.player.volume() > 0 ? 0 : 0.5)
    const muted = !settings().muted
    settings().set('muted', muted)
    engine.setVolume(muted ? 0 : settings().volume)
  },

  setShuffle(shuffle) {
    const state = get()
    if (shuffle === state.shuffle) return
    if (shuffle) {
      const unshuffled = [...state.queue]
      const result = shuffleWithCurrentFirst(state.queue, state.index)
      set({ shuffle: true, unshuffled, queue: result.queue, index: result.index })
    } else if (state.unshuffled) {
      const current = state.queue[state.index]
      const found = positionOf(state.unshuffled, current)
      // What is playing always stays in the queue, even if the old order doesn't know it.
      const restored = current && found < 0 ? [current, ...state.unshuffled] : state.unshuffled
      set({ shuffle: false, queue: restored, unshuffled: null, index: Math.max(0, found) })
    } else {
      set({ shuffle: false })
    }
    engine.clearPendingTransition()
  },

  cycleShuffle() {
    if (remote.player) return remote.player.cycleShuffle()
    const next: ShuffleMode = { off: 'shuffle', shuffle: 'karousel', karousel: 'off' }[
      shuffleModeOf(get().shuffle, settings().injektAutoQueue)
    ] as ShuffleMode
    const toast = useToast.getState().show
    if (next === 'shuffle') {
      get().setShuffle(true)
      toast(t('Shuffle on'), 'info')
    } else if (next === 'karousel') {
      // A repeating queue never runs out, so Karousel would never get a turn.
      if (get().repeat !== 'off') {
        set({ repeat: 'off' })
        engine.clearPendingTransition()
      }
      settings().set('injektAutoQueue', true)
      toast(t('Karousel on: when the queue runs out, music like it keeps playing'), 'info')
    } else {
      settings().set('injektAutoQueue', false)
      get().setShuffle(false)
      toast(t('Shuffle and Karousel off'), 'info')
    }
    return next
  },

  cycleRepeat() {
    if (remote.player) return remote.player.cycleRepeat()
    const order: RepeatMode[] = ['off', 'all', 'one']
    const next = order[(order.indexOf(get().repeat) + 1) % order.length]
    if (get().repeat === 'off' && settings().injektAutoQueue) {
      useToast.getState().show(t("Repeat on: Karousel waits until repeat is off again"), 'info')
    }
    set({ repeat: next })
    engine.clearPendingTransition()
  },

  async jumpTo(index) {
    if (remote.player) return remote.player.jumpTo(index)
    const state = get()
    if (index < 0 || index >= state.queue.length) return
    set({ index, transition: null })
    const fade = settings().crossfadeOnSkip ? Math.min(settings().crossfadeSeconds, 2) : 0
    if (await engine.skipTo(state.queue[index], { fade })) onTrackStarted(get())
  },

  enqueue(songs, position = 'end') {
    if (!songs.length) return
    const state = get()
    if (!state.queue.length) {
      void get().playNow(songs, 0, t('Queue'))
      return
    }
    if (remote.player) remote.player.add(songs, position)
    else {
      const queue = [...state.queue]
      // What you add yourself goes ahead of what Karousel added to keep going.
      const karouselFrom = queue.findIndex((song, i) => i > state.index && song.kultrKarousel)
      if (position === 'next') queue.splice(state.index + 1, 0, ...songs)
      else if (karouselFrom >= 0) queue.splice(karouselFrom, 0, ...songs)
      else queue.push(...songs)
      set({ queue, unshuffled: addToUnshuffled(state.unshuffled, songs, state.current(), position) })
      engine.clearPendingTransition()
    }
    useToast
      .getState()
      .show(
        songs.length === 1
          ? t("Added “%@” to the queue", songs[0].title)
          : t("Added %@ tracks to the queue", songs.length),
        'success',
      )
  },

  removeAt(index) {
    const state = get()
    if (index < 0 || index >= state.queue.length) return
    if (index === state.index) return
    if (remote.player) return remote.player.removeAt(index)
    const queue = state.queue.filter((_, i) => i !== index)
    // Gone from the order before shuffling too, or it would be back when shuffle goes off.
    const gone = state.unshuffled ? positionOf(state.unshuffled, state.queue[index]) : -1
    set({
      queue,
      index: index < state.index ? state.index - 1 : state.index,
      unshuffled: state.unshuffled?.filter((_, i) => i !== gone) ?? null,
    })
    engine.clearPendingTransition()
  },

  move(from, to) {
    const state = get()
    if (from === to || from < 0 || to < 0 || from >= state.queue.length || to >= state.queue.length) {
      return
    }
    if (remote.player) return remote.player.move(from, to)
    const queue = [...state.queue]
    const [moved] = queue.splice(from, 1)
    queue.splice(to, 0, moved)
    let index = state.index
    if (from === state.index) index = to
    else if (from < state.index && to >= state.index) index -= 1
    else if (from > state.index && to <= state.index) index += 1
    set({ queue, index })
    engine.clearPendingTransition()
  },

  clearQueue() {
    if (remote.player) return remote.player.clear()
    const state = get()
    const current = state.queue[state.index]
    set({ queue: current ? [current] : [], index: current ? 0 : -1, unshuffled: null })
    engine.clearPendingTransition()
  },

  setSleepTimer(minutes, afterTrack = false) {
    const before = get().sleepTimerAfterTrack
    if (minutes === null && !afterTrack) set({ sleepTimerEndsAt: null, sleepTimerAfterTrack: false })
    else {
      set({
        sleepTimerEndsAt: minutes ? Date.now() + minutes * 60_000 : null,
        sleepTimerAfterTrack: afterTrack,
      })
    }
    // A mix into the next track would start before this one ends, so there is
    // none while the timer waits for the end of the track.
    if (before !== get().sleepTimerAfterTrack) engine.clearPendingTransition()
  },

  async playStation(station) {
    const pool = await stationPool(station)
    if (!pool.length) {
      useToast.getState().show(emptyStation(station), 'warning')
      return false
    }
    stationPoolCache = { id: station.id, pool }
    const first = pool[Math.floor(Math.random() * pool.length)]
    // Another device gets a long mix at once: the station itself stays here.
    const rest = stationPicks(pool, first[1], await recentlyPlayed(), new Set([first[0].id]), remote.player ? 40 : 4)
    if (remote.player) {
      remote.player.start([first[0], ...rest], 0, t("Station: %@", stationName(station)))
      return true
    }
    const songs = [first[0], ...rest.map((song) => ({ ...song, kultrKarousel: true }))]
    startingStation = true
    try {
      set({ station })
      await get().playNow(songs, 0, t("Station: %@", stationName(station)))
    } finally {
      startingStation = false
    }
    useToast.getState().show(t("Station: %@", stationName(station)), 'info')
    return true
  },

  async switchStation(station) {
    const state = get()
    const current = state.current()
    if (!state.station || !current || state.playback !== 'playing') {
      await get().playStation(station)
      return
    }
    const pool = await stationPool(station)
    if (!pool.length) {
      useToast.getState().show(emptyStation(station), 'warning')
      return
    }
    stationPoolCache = { id: station.id, pool }
    set({ station, source: t("Station: %@", stationName(station)) })
    const picks = await stationNext(current, [current], 6)
    const fresh = get()
    if (!picks.length || fresh.station?.id !== station.id) return
    // The old station's lined-up songs go; what you queued yourself stays.
    const kept = fresh.queue.filter((song, i) => i <= fresh.index || !song.kultrKarousel)
    const added = picks.map((song) => ({ ...song, kultrKarousel: true }))
    const mine = kept.slice(fresh.index + 1)
    set({ queue: [...kept.slice(0, fresh.index + 1), ...added.slice(0, 1), ...mine, ...added.slice(1)], unshuffled: null })
    engine.clearPendingTransition()
    useToast.getState().show(t("Station: %@", stationName(station)), 'info')
    // Mix straight into the new station rather than waiting for the end of the track.
    window.setTimeout(() => void get().mixNow(), 1200)
  },

  endStation() {
    if (!get().station) return
    set({ station: null })
    if (!settings().injektAutoQueue) onKarouselChanged(false)
  },

  async mixNow() {
    const state = get()
    if (!state.peekNext()) return false
    if (remote.player) {
      remote.player.mix()
      return true
    }
    if (engine.mixNow()) return true
    // Not planned yet: a short crossfade instead of a cut.
    const nextIdx = nextIndex(state) ?? state.index
    set({ index: nextIdx, transition: null })
    const fade = Math.max(3, Math.min(8, settings().crossfadeSeconds || 6))
    if (await engine.skipTo(state.queue[nextIdx], { fade })) onTrackStarted(get())
    return true
  },

  async takeOver({ songs, index, position, play, source, repeat }) {
    get().init()
    set({
      queue: songs,
      index: Math.max(0, Math.min(index, songs.length - 1)),
      unshuffled: null,
      shuffle: false,
      repeat,
      source,
      station: null,
      transition: null,
      currentTime: position,
    })
    const song = get().current()
    if (!song) return
    if (!(await engine.play(song, { startAt: position, autoplay: play }))) return
    set({ currentTime: position, duration: song.duration ?? 0 })
    if (play) onTrackStarted(get())
    else {
      listenedSeconds = 0
      lastMediaTime = null
      scrobbledFor = null
      setMediaSessionMetadata(song)
    }
  },

  dropVisit(visit) {
    const state = get()
    const here = (song: Song) => song.kultrVisit?.visit !== visit
    if (state.queue.every(here) || remote.player) return
    const current = state.current()
    const queue = state.queue.filter(here)
    if (current && !here(current)) {
      engine.stop()
      set({ playback: 'idle', currentTime: 0, duration: 0, transition: null, source: '' })
    }
    set({
      queue,
      unshuffled: state.unshuffled?.filter(here) ?? null,
      index: queue.length ? Math.min(queue.length - 1, Math.max(0, state.queue.slice(0, state.index).filter(here).length)) : -1,
    })
    engine.clearPendingTransition()
  },

  async restoreSession() {
    if (!settings().resumeOnStart) return
    try {
      const raw = localStorage.getItem(SESSION_KEY)
      if (!raw) return
      const saved = JSON.parse(raw) as SavedSession
      if (!saved.queue?.length) return
      get().init()
      restoring = true
      set({
        queue: saved.queue,
        index: Math.max(0, Math.min(saved.index, saved.queue.length - 1)),
        source: saved.source ?? '',
      })
      const song = get().current()
      if (song) {
        if (await engine.play(song, { startAt: saved.position ?? 0, autoplay: false })) {
          set({ currentTime: saved.position ?? 0, duration: song.duration ?? 0 })
          setMediaSessionMetadata(song)
        }
      }
    } catch {
      /* corrupt session; ignore */
    } finally {
      restoring = false
    }
  },
}))

// --------------------------------------------------------------- internals --

/**
 * Count how much of the track has actually been heard.
 *
 * Measured by how far the track moved on, not by how often this is called:
 * in a background tab ticks arrive once a second or less, and the old rule
 * (wall-clock gaps under a second) threw all of that listening away, so
 * tracks played with Kultr in the background were never counted or sent.
 * A jump the wall clock cannot account for is a seek and is not counted.
 */
function trackListening(currentTime: number, duration: number): void {
  const now = performance.now()
  const wall = lastTickAt ? (now - lastTickAt) / 1000 : 0
  lastTickAt = now
  if (lastMediaTime !== null && usePlayer.getState().playback === 'playing') {
    const advanced = currentTime - lastMediaTime
    // Allow for tempo-matched playback (a few percent fast) and timer jitter.
    if (advanced > 0 && advanced <= wall * 1.15 + 0.5) listenedSeconds += advanced
  }
  lastMediaTime = currentTime

  const song = usePlayer.getState().current()
  if (!song) return

  const threshold = Math.min(240, Math.max(20, (duration || song.duration || 0) * 0.5))
  if (listenedSeconds >= threshold && scrobbledFor !== song.id) {
    scrobbledFor = song.id
    void submitScrobble(song, listenedSeconds, currentTime >= (duration || 0) - 5)
  }
}

async function submitScrobble(song: Song, seconds: number, completed: boolean): Promise<void> {
  // Internet radio and a visitor's music are not library tracks: nothing to count, nothing to send.
  if (isForeign(song)) return
  const playedAt = Date.now()
  const send = settings().scrobble
  // Written as pending first, so a play that cannot be sent right now is
  // queued rather than lost; it goes out later with this timestamp.
  const entryId = await addHistory({
    songId: song.id,
    playedAt,
    seconds: Math.round(seconds),
    completed,
    source: usePlayer.getState().source,
    pending: send || undefined,
    owner: useAuth.getState().activeId ?? undefined,
  }).catch(() => undefined)

  // Counted locally straight away, so the home page and the Listening page
  // reflect it without waiting for the next sync to read the server's count.
  const played = new Date(playedAt).toISOString()
  await patchSong(song.id, { playCount: (song.playCount ?? 0) + 1, played }).catch(() => {})
  if (song.albumId) {
    const album = await getAlbum(song.albumId).catch(() => undefined)
    if (album) await patchAlbum(album.id, { playCount: (album.playCount ?? 0) + 1, played }).catch(() => {})
  }

  if (!send) return
  try {
    await sendPlay(entryId, song.id, playedAt)
    // Evidently online: anything that queued up while we were not goes too.
    void flushPendingScrobbles()
  } catch {
    /* stays pending; sent on the next sync, reconnect or return online */
  }
}

function onTrackStarted(state: PlayerState): void {
  const song = state.current()
  if (!song) return
  ranOut = false
  listenedSeconds = 0
  lastTickAt = 0
  lastMediaTime = null
  scrobbledFor = null
  setMediaSessionMetadata(song)

  if (nowPlayingFor !== song.id && settings().scrobble && !song.kultrVisit) {
    nowPlayingFor = song.id
    void maybeClient()
      ?.scrobble(song.id, false)
      .catch(() => {})
  }

  // This track and the next are analysed straight away by the transition
  // planner, which the engine asks for as soon as playback is under way.
  // Looking one further ahead means a skip lands on a track that is ready too.
  if (settings().injektEnabled && settings().injektAnalyseAhead) {
    const { queue, index } = usePlayer.getState()
    const afterNext = queue[index + 2]
    if (afterNext && !isForeign(afterNext)) void analyseTrack(afterNext)
  }
}

let extending: { seed: string | undefined; done: Promise<boolean> } | null = null

/** Set while a station starts, so playNow does not end it. */
let startingStation = false
let stationPoolCache: { id: string; pool: [Song, TrackAnalysis | undefined][] } | null = null

/** Whether the queue keeps going when it runs out: Karousel, or a station. */
function keepsGoing(): boolean {
  return settings().injektAutoQueue || usePlayer.getState().station !== null
}

const RECENT_MS = 3 * 60 * 60 * 1000

async function recentlyPlayed(): Promise<Set<string>> {
  return new Set(await songIdsPlayedSince(Date.now() - RECENT_MS).catch(() => [] as string[]))
}

/** The station's next `count` songs, mixing well out of `seed`. */
async function stationNext(seed: Song | null, queued: Song[], count: number): Promise<Song[]> {
  const station = usePlayer.getState().station
  if (!station) return []
  if (stationPoolCache?.id !== station.id) stationPoolCache = { id: station.id, pool: await stationPool(station) }
  const seedAnalysis = seed ? await getAnalysis(seed.id) : undefined
  return stationPicks(stationPoolCache.pool, seedAnalysis, await recentlyPlayed(), new Set(queued.map((song) => song.id)), count)
}

function emptyStation(station: Station): string {
  return needsAnalysis(station)
    ? t('Nothing fits “%@” yet. It needs InjeKt’s analysis: open Sync and press Analyse missing.', stationName(station))
    : t('Nothing in your library fits “%@”.', stationName(station))
}

/** In a timed sleep timer's last 15 minutes, Karousel's calmest picks go first. */
function windingDown(): boolean {
  const ends = usePlayer.getState().sleepTimerEndsAt
  return Boolean(ends && settings().sleepWindDown && ends - Date.now() <= 15 * 60_000)
}

async function calmestFirst(songs: Song[]): Promise<Song[]> {
  const known = new Map<string, TrackAnalysis>()
  for (const song of songs) {
    const analysis = await getAnalysis(song.id)
    if (analysis) known.set(song.id, analysis)
  }
  return orderCalmestFirst(songs, (song) => known.get(song.id))
}

/**
 * Karousel: add music like what has been playing to the end of the queue.
 * One batch at a time: asking again for the same track waits for the batch
 * on its way, and asking for another track (something new started playing)
 * waits for it to settle, then starts that track's own.
 */
function extendQueue(): Promise<boolean> {
  const seed = usePlayer.getState().current()?.id
  if (extending && extending.seed === seed) return extending.done
  const done: Promise<boolean> = (extending?.done ?? Promise.resolve(false))
    .then(() => addKarouselSongs())
    .finally(() => {
      if (extending?.done === done) extending = null
    })
  extending = { seed, done }
  return done
}

async function addKarouselSongs(): Promise<boolean> {
  const { queue, index } = usePlayer.getState()
  const seed = queue[index]
  // After somebody else's music it stays quiet: this library knows nothing like it.
  if (!seed || seed.kultrVisit) return false
  // The track playing and the ones before it, and a couple the user chose
  // themselves, so the music stays close to where it started.
  const before = queue.slice(Math.max(0, index - 4), index).reverse()
  const chosen = shuffled(queue.filter((song, i) => !song.kultrKarousel && i !== index && !before.includes(song))).slice(0, 2)
  let songs: Song[]
  try {
    const station = usePlayer.getState().station
    songs = station ? await stationNext(seed, queue, 8) : await karouselNext([seed, ...before, ...chosen], queue)
    if (windingDown() && songs.length > 1) songs = await calmestFirst(songs)
  } catch (err) {
    console.warn('[kultr] Karousel could not find anything to add', err)
    return false
  }
  // Switched off meanwhile, or something else started playing.
  const fresh = usePlayer.getState()
  if (!songs.length || !keepsGoing() || fresh.current()?.id !== seed.id) return false
  const added = songs.map((song) => ({ ...song, kultrKarousel: true }))
  usePlayer.setState({
    queue: [...fresh.queue, ...added],
    unshuffled: fresh.unshuffled ? [...fresh.unshuffled, ...added] : null,
  })
  return true
}

/**
 * Karousel was switched. Off: the songs it added that have not played yet
 * leave the queue. On: if the queue has already run out, it plays on with
 * music like it; otherwise the next plan tops the queue up.
 */
function onKarouselChanged(on: boolean): void {
  const state = usePlayer.getState()
  // Switching Karousel off ends a station too.
  if (!on && state.station) usePlayer.setState({ station: null })
  if (!on) {
    const gone = new Set(state.queue.slice(state.index + 1).filter((song) => song.kultrKarousel))
    if (!gone.size) return
    // The unshuffled order may hold copies (a heart patches both), so by id there.
    const goneIds = new Set([...gone].map((song) => song.id))
    usePlayer.setState({
      queue: state.queue.filter((song) => !gone.has(song)),
      unshuffled: state.unshuffled?.filter((song) => !(song.kultrKarousel && goneIds.has(song.id))) ?? null,
    })
    engine.clearPendingTransition()
    return
  }
  if (!state.current()) return
  if (ranOut && state.playback !== 'playing') void state.next(false)
  else if (!state.peekNext()) engine.clearPendingTransition()
}

let preparing = false
let prepareAgain = false

/**
 * Plan the hand-over to the next track. Called by the engine as soon as a
 * track starts playing — analysing both tracks and planning then, rather
 * than near the end, leaves the whole track to choose a mix point from and
 * plenty of time for a first-time analysis. Anything that changes what comes
 * next (a queue edit, shuffle, a seek) clears the plan and it is made again.
 */
async function prepareNextTransition(): Promise<void> {
  // Asked again while a plan is being made (the queue changed under it):
  // finish this one, then start over with the new situation.
  if (preparing) {
    prepareAgain = true
    return
  }
  preparing = true
  try {
    const state = usePlayer.getState()
    // It stops at the end of this track, so there is nothing to mix into.
    if (state.sleepTimerAfterTrack) return
    let next = state.peekNext()

    if (!next && keepsGoing()) {
      if (await extendQueue()) next = usePlayer.getState().peekNext()
    }
    if (!next) return

    const current = state.current()
    if (!current) return

    const plan = await planTransition(current, next, {
      durationA: engine.duration,
      currentTime: engine.currentTime,
    })
    // Bail out if the track or what follows it changed while we were planning.
    const fresh = usePlayer.getState()
    if (fresh.current()?.id !== current.id || fresh.peekNext()?.id !== next.id) return
    if (prepareAgain || fresh.sleepTimerAfterTrack) return
    engine.setPendingTransition(next, plan)
    usePlayer.setState({ lastPlan: { plan, fromId: current.id } })
  } catch (err) {
    console.warn('[kultr] could not plan the next transition', err)
  } finally {
    preparing = false
    if (prepareAgain) {
      prepareAgain = false
      void prepareNextTransition()
    }
  }
}

function checkSleepTimer(): void {
  const { sleepTimerEndsAt } = usePlayer.getState()
  if (!sleepTimerEndsAt) return
  if (Date.now() >= sleepTimerEndsAt) {
    usePlayer.setState({ sleepTimerEndsAt: null })
    engine.pause()
    useToast.getState().show(t("Sleep timer finished. Good night."), 'info')
  }
}

// ------------------------------------------------------------ media session --

function setMediaSessionMetadata(song: Song): void {
  if (!('mediaSession' in navigator)) return
  const client = maybeClient()
  const visiting = song.kultrVisit ? visitCover(song) : ''
  const art = song.kultrVisit ? '' : client?.coverArtUrl(song.coverArt ?? song.albumId, 512)
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: song.artist ?? t('Unknown artist'),
      album: song.album ?? '',
      artwork: art
        ? [
            { src: client!.coverArtUrl(song.coverArt ?? song.albumId, 192), sizes: '192x192' },
            { src: client!.coverArtUrl(song.coverArt ?? song.albumId, 384), sizes: '384x384' },
            { src: art, sizes: '512x512' },
          ]
        : visiting
          ? [{ src: visiting, sizes: '320x320', type: 'image/jpeg' }]
          : [],
    })
  } catch {
    /* Firefox occasionally throws on artwork URLs */
  }
}

function updateMediaSessionState(playback: PlaybackState): void {
  if (!('mediaSession' in navigator)) return
  navigator.mediaSession.playbackState =
    playback === 'playing' ? 'playing' : playback === 'paused' ? 'paused' : 'none'
}

function updatePositionState(currentTime: number, duration: number): void {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return
  if (!Number.isFinite(duration) || duration <= 0) return
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(currentTime, duration),
      playbackRate: 1,
    })
  } catch {
    /* ignore */
  }
}

function setupMediaSession(get: () => PlayerState): void {
  if (!('mediaSession' in navigator)) return
  // Play only ever starts and Pause only ever stops. A headset or the system
  // can send either one when Kultr is already there (a call ending, say), and
  // toggling would then do the opposite of what was pressed.
  const playing = () => get().playback === 'playing' || get().playback === 'loading'
  const pause = () => {
    if (playing()) void get().toggle()
  }
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    [
      'play',
      () => {
        if (!playing()) void get().toggle()
      },
    ],
    ['pause', pause],
    ['previoustrack', () => void get().previous()],
    ['nexttrack', () => void get().next(true)],
    ['stop', pause],
    [
      'seekto',
      (details) => {
        if (typeof details.seekTime === 'number') get().seek(details.seekTime)
      },
    ],
    ['seekbackward', (details) => get().seek(Math.max(0, playbackTime() - (details.seekOffset ?? 10)))],
    ['seekforward', (details) => get().seek(playbackTime() + (details.seekOffset ?? 10))],
  ]
  for (const [action, handler] of handlers) {
    try {
      navigator.mediaSession.setActionHandler(action, handler)
    } catch {
      /* action not supported in this browser */
    }
  }
}
