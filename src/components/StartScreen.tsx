import { useEffect, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { pickLine, startLines } from '@/lib/startLines'
import { useStart } from '@/store/start'

const LAST_KEY = 'kultr.start.line'

/** Picked once per start, so changing the language keeps the same line. */
let picked: number | null = null
function lineOfThisStart(count: number): number {
  if (picked !== null) return picked
  let last: number | null = null
  try {
    const saved = localStorage.getItem(LAST_KEY)
    last = saved === null ? null : Number(saved)
  } catch {
    /* private mode */
  }
  picked = pickLine(count, last)
  try {
    localStorage.setItem(LAST_KEY, String(picked))
  } catch {
    /* private mode */
  }
  return picked
}

/** How long index.html waits before it draws the K itself. */
const BOOT_WAIT_MS = 300

/**
 * When the K began to be drawn, in milliseconds from now: 0, or before now
 * when Kultr took so long to load that index.html began without it.
 */
let began: number | null = null
function drawingSince(): number {
  if (began !== null) return began
  const time = document.querySelector('#kultr-boot path')?.getAnimations?.()[0]?.currentTime
  began = typeof time === 'number' ? Math.min(0, BOOT_WAIT_MS - time) : 0
  return began
}

/** The K of the logo without its tile, drawn by one line: the same as in index.html, which shows it until this does. */
export function KMark({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="214 214 596 596" aria-hidden="true">
      <path pathLength={1} d="M257.8,693.5L257.8,330.5A81.9,81.9 0 0,1 339.7,248.6A81.9,81.9 0 0,1 421.6,330.5L421.6,397.1A35.9,35.9 0 0,0 482.8,422.5L637.4,267.9A75.4,75.4 0 0,1 744.1,267.9A75.4,75.4 0 0,1 744.1,374.5L632,486.6A35.9,35.9 0 0,0 632,537.4L744.1,649.5A75.4,75.4 0 0,1 744.1,756.1A75.4,75.4 0 0,1 637.4,756.1L482.8,601.5A35.9,35.9 0 0,0 421.6,626.9L421.6,693.5A81.9,81.9 0 0,1 339.7,775.4A81.9,81.9 0 0,1 257.8,693.5Z" />
    </svg>
  )
}

/**
 * What Kultr opens with: a line that draws the K, and then a button that says
 * something else each time. Kultr starts behind it (it reconnects and brings the queue back, but
 * plays nothing), so the button only has to fade the screen away.
 */
export function StartScreen() {
  const screen = useStart((state) => state.screen)
  const leave = useStart((state) => state.leave)
  const [line] = useState(() => {
    const lines = startLines()
    return lines[lineOfThisStart(lines.length)]
  })

  const [since] = useState(drawingSince)

  // Nothing behind the screen can be reached until the button is pressed:
  // not with Tab, and not with Kultr's own keys (Space would play).
  useEffect(() => {
    if (screen !== 'open') return
    const root = document.getElementById('root')
    root?.setAttribute('inert', '')
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      event.stopPropagation()
      if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
        event.preventDefault()
        leave()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      root?.removeAttribute('inert')
    }
  }, [screen, leave])

  if (screen === 'gone') return null
  return createPortal(
    <div className="start" data-leaving={screen === 'leaving' || undefined} style={{ '--draw-from': `${since}ms` } as CSSProperties}>
      <KMark className="start__mark" />
      <button className="start__go" onClick={leave}>
        {line}
      </button>
    </div>,
    document.body,
  )
}
