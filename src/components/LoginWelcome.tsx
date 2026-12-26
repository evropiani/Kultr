import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { maybeClient } from '@/api/subsonic'
import { artUrl } from '@/lib/artwork'
import { prefersReducedMotion } from '@/lib/motion'
import { t } from '@/i18n'

const ROW = 4
const COVERS = 2 * ROW
/** Long enough to read and to see the covers arrive; a click is faster. */
const STAY_MS = 2_600
const MOST_MS = 4_500

/** "Welcome, Mia", with covers from the library that was just opened. */
export function LoginWelcome({ name, onDone }: { name: string; onDone: () => void }) {
  const [covers, setCovers] = useState<string[]>([])
  const [shown, setShown] = useState(0)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    let here = true
    void maybeClient()
      ?.getAlbumList2({ type: 'random', size: COVERS * 2 })
      .then((albums) => {
        const some = albums.filter((album) => album.coverArt).slice(0, COVERS)
        // Two full rows or one, never a row with gaps.
        const full = some.length === COVERS ? COVERS : ROW
        if (here) setCovers(some.slice(0, full).map((album) => artUrl(album, 300)))
      })
      .catch(() => {})
    const last = window.setTimeout(() => done.current(), MOST_MS)
    return () => {
      here = false
      window.clearTimeout(last)
    }
  }, [])

  // The time runs once the covers are there, so a slow server's are seen too.
  const ready = covers.length > 0 && shown >= covers.length
  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => done.current(), prefersReducedMotion() ? STAY_MS - 800 : STAY_MS)
    return () => window.clearTimeout(timer)
  }, [ready])

  return (
    <button type="button" className="hello" onClick={onDone}>
      <span className="hello__covers" style={{ '--covers': Math.min(ROW, covers.length || ROW) } as CSSProperties} aria-hidden="true">
        {covers.map((cover, i) => (
          <img key={cover} src={cover} alt="" style={{ animationDelay: `${i * 70}ms` }} onLoad={() => setShown((count) => count + 1)} onError={() => setShown((count) => count + 1)} />
        ))}
      </span>
      <span className="hello__name" role="status">
        {t('Welcome, %@', name)}
      </span>
    </button>
  )
}
