import { useEffect, useState } from 'react'
import {
  Heart,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Timer,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { artUrl } from '@/lib/artwork'
import { toggleStarSong } from '@/lib/actions'
import { playbackTime, usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { Art } from './ui'
import { Scrubber, overlapRegion } from './Scrubber'
import { SleepTimerMenu } from './SleepTimer'
import { CastButton } from './Cast'
import { DevicesButton, PlayingOn, useControlled } from './Devices'
import { useVolumeShown } from '@/connect/shown'
import { RepeatButton, ShuffleButton } from './ModeButtons'
import { NextButton } from './NextButton'
import { useBeatGrid } from '@/lib/beatGrid'
import { t } from '@/i18n'


export function PlayerBar() {
  const player = usePlayer()
  const song = player.current()
  const { injektEnabled, crossfadeEnabled, crossfadeSeconds } = useSettings()
  const volume = useVolumeShown()
  const controlled = useControlled()
  const setSetting = useSettings((state) => state.set)
  const setNowPlaying = useUi((state) => state.setNowPlaying)
  const setQueue = useUi((state) => state.setQueue)
  const queueOpen = useUi((state) => state.queueOpen)
  const [starred, setStarred] = useState(false)

  useEffect(() => setStarred(Boolean(song?.starred)), [song?.id, song?.starred])
  const beats = useBeatGrid(song?.id)

  if (!song) {
    return (
      <footer className="player glass glass-strong">
        <div className="player__meta">
          <div className="player__art" style={{ display: 'grid', placeItems: 'center' }}>
            <ListMusic size={20} opacity={0.4} />
          </div>
          <div className="player__text">
            <span className="player__title">{t("Nothing playing")}</span>
            <span className="player__artist">{t("Pick something from your library")}</span>
          </div>
        </div>
        <div className="player__center">
          <div className="player__buttons">
            <button className="iconbtn" disabled>
              <SkipBack size={18} />
            </button>
            <button className="player__play" disabled>
              <Play size={18} fill="currentColor" />
            </button>
            <button className="iconbtn" disabled>
              <SkipForward size={18} />
            </button>
          </div>
        </div>
        <div className="player__right">
          <PlayingOn compact />
          <DevicesButton />
        </div>
      </footer>
    )
  }

  const playing = player.playback === 'playing'
  const duration = player.duration || song.duration || 0
  const overlap = overlapRegion(
    player.currentPlan(),
    duration,
    injektEnabled,
    crossfadeEnabled,
    crossfadeSeconds,
  )

  return (
    <footer className="player glass glass-strong">
      <div className="player__meta">
        <div className="player__art" onClick={() => setNowPlaying(true)} title={t("Open the full player")}>
          <Art src={artUrl(song, 160)} alt={song.album ?? song.title} />
        </div>
        <div className="player__text">
          <span className="player__title">{song.title}</span>
          <span className="player__artist">
            {song.artist}
            {song.album ? ` — ${song.album}` : ''}
          </span>
        </div>
        {song.kultrVisit ? null : (
          <button
            className="iconbtn"
            data-active={starred}
            aria-label={starred ? t("Remove from favourites") : t("Add to favourites")}
            onClick={async () => setStarred(await toggleStarSong(song, starred))}
          >
            <Heart size={16} fill={starred ? 'currentColor' : 'none'} />
          </button>
        )}
        {player.transition ? (
          <span className="badge" data-tone="accent" title={player.transition.plan.reason}>
            <Sparkles size={11} />
            {t("Mixing")}</span>
        ) : null}
        <PlayingOn compact />
      </div>

      <div className="player__center">
        <div className="player__buttons">
          <ShuffleButton size={16} />
          <button className="iconbtn" aria-label={t("Previous track")} onClick={() => void player.previous()}>
            <SkipBack size={18} fill="currentColor" />
          </button>
          <button
            className="player__play"
            aria-label={playing ? t("Pause") : t("Play")}
            onClick={() => void player.toggle()}
          >
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          <NextButton size={18} />
          <RepeatButton size={16} />
        </div>
        <Scrubber
          getTime={playbackTime}
          duration={duration}
          onSeek={player.seek}
          overlap={overlap}
          active={playing}
          beats={beats}
        />
      </div>

      <div className="player__right">
        {/* These are about this device's own playback. */}
        {controlled ? null : (
          <>
            <button
              className="iconbtn"
              data-active={injektEnabled}
              aria-label={injektEnabled ? t("Turn InjeKt off") : t("Turn InjeKt on")}
              aria-pressed={injektEnabled}
              title={
                injektEnabled
                  ? t("InjeKt is on — transitions are beat-matched and key-aware")
                  : t("InjeKt is off — plain crossfade between tracks")
              }
              onClick={() => setSetting('injektEnabled', !injektEnabled)}
            >
              <Sparkles size={17} />
            </button>
            <CastButton />
            <SleepTimerMenu>
              <Timer size={16} />
            </SleepTimerMenu>
          </>
        )}
        <DevicesButton />
        <button
          className="iconbtn"
          data-active={queueOpen}
          aria-label={t("Queue")}
          onClick={() => setQueue(!queueOpen)}
        >
          <ListMusic size={17} />
        </button>
        {volume === null ? null : (
          <div className="player__volume">
            <button
              className="iconbtn"
              aria-label={volume === 0 ? t("Unmute") : t("Mute")}
              onClick={player.toggleMute}
            >
              {volume === 0 ? (
                <VolumeX size={17} />
              ) : volume < 0.5 ? (
                <Volume1 size={17} />
              ) : (
                <Volume2 size={17} />
              )}
            </button>
            <input
              className="slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              aria-label={t("Volume")}
              style={{ ['--fill' as string]: `${volume * 100}%` }}
              onChange={(event) => player.setVolume(Number(event.target.value))}
            />
          </div>
        )}
        <button
          className="iconbtn"
          aria-label={t("Open the full player")}
          title={t("Open the full player")}
          onClick={() => setNowPlaying(true)}
        >
          <Maximize2 size={16} />
        </button>
      </div>
    </footer>
  )
}
