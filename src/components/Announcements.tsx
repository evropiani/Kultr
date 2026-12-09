import { useEffect, useRef, useState } from 'react'
import { ANNOUNCEMENTS_URL, parseAnnouncements, waitingAnnouncements, type Announcement } from '@/lib/announcements'
import { Modal } from './ui'
import { t } from '@/i18n'

const CLOSED_KEY = 'kultr.announcements.closed'
/** The file is read again at most this often, when Kultr comes back to the screen. */
const EVERY_MS = 10 * 60 * 1000

function readClosed(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeClosed(closed: Set<string>): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed]))
  } catch {
    /* private mode */
  }
}

const platform = (): 'web' | 'desktop' =>
  (window as unknown as { kultrDesktop?: unknown }).kultrDesktop ? 'desktop' : 'web'

/**
 * Announcements from kultr.cc for Kultr on the web or the desktop, one at a
 * time in a dialog. The file is read when Kultr opens and when it comes back
 * to the screen, at most every ten minutes. Closing one, or following its
 * link, keeps it closed in this browser; the next one follows. Offline, or
 * with a broken file, nothing shows. `npm run dev` doesn't ask.
 */
export function Announcements() {
  const [waiting, setWaiting] = useState<Announcement[]>([])
  // False while one fades out, before the next comes in.
  const [shown, setShown] = useState(true)
  const checkedAt = useRef(0)
  const checking = useRef(false)

  useEffect(() => {
    if (import.meta.env.DEV) return
    const check = async () => {
      if (checking.current || document.visibilityState !== 'visible') return
      if (checkedAt.current && Date.now() - checkedAt.current < EVERY_MS) return
      checking.current = true
      try {
        const response = await fetch(ANNOUNCEMENTS_URL, { cache: 'no-store' })
        if (!response.ok) return
        const all = parseAnnouncements(await response.text())
        if (!all) return
        checkedAt.current = Date.now()
        setWaiting(waitingAnnouncements(all, readClosed(), 'Kultr', platform(), __KULTR_VERSION__))
      } catch {
        /* offline */
      } finally {
        checking.current = false
      }
    }
    void check()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const current = waiting[0]

  const close = () => {
    if (!current) return
    const closed = readClosed()
    closed.add(current.id)
    writeClosed(closed)
    setShown(false)
    window.setTimeout(() => {
      setWaiting((list) => list.filter((item) => item.id !== current.id))
      setShown(true)
    }, 300)
  }

  return (
    <Modal
      open={Boolean(current) && shown}
      onClose={close}
      title={current?.title ?? ''}
      footer={
        current?.link ? (
          <>
            <button className="pill" onClick={close}>
              {t('Close')}
            </button>
            <a className="pill pill-accent" href={current.link} target="_blank" rel="noopener noreferrer" onClick={close}>
              {current.button ?? t('Open')}
            </a>
          </>
        ) : (
          <button className="pill pill-accent" onClick={close}>
            {t('OK')}
          </button>
        )
      }
    >
      {current?.body ? <p className="announcement__body">{current.body}</p> : null}
    </Modal>
  )
}
