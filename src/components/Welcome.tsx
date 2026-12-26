import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useSettings, WAS_INSTALLED } from '@/store/settings'
import { desktop } from '@/local/folders'
import { Modal } from './ui'
import { WelcomeDrawing } from './WelcomeDrawing'
import { t } from '@/i18n'

const SLIDES = [
  {
    drawing: 'mix',
    title: 'Mixes like a DJ',
    text: 'InjeKt finds the tempo and key of every song and blends it into the next one on the beat. Click Next to skip, or hold it to mix into the next song right away.',
  },
  {
    drawing: 'konnekt',
    title: 'Every device, one player',
    text: 'With Konnekt, your computer plays and your phone is the remote, or the other way round. A code is enough to play your music at a friend’s, without giving them your login.',
  },
  {
    drawing: 'edit',
    title: 'Make the cut',
    text: 'Trim a long intro, cut out a part, or correct the title, cover and lyrics. If you run the server, the change is saved there too, and the original is kept for 7 days.',
    // A browser can't change files.
    onlyDesktop: true,
  },
  {
    drawing: 'endless',
    title: 'It never runs out',
    text: 'Stations play endless mixes by tempo, energy or decade. Press shuffle twice for Karousel, and similar music keeps coming when your queue ends.',
    link: { to: '/stations', label: 'See the stations' },
  },
  {
    drawing: 'yours',
    title: 'Make it yours',
    text: 'Any accent colour, light, dark or night, and your own Home page. And one tip: press / to search, or to say what you want, such as “play Night Drive” or “sleep in 30 minutes”.',
    link: { to: '/settings', label: 'Open Settings' },
  },
] as const

/** A short tour on the first start, once. */
export function Welcome() {
  const seen = useSettings((state) => state.hasSeenWelcome)
  const setSetting = useSettings((state) => state.set)
  // Someone who used Kultr before the tour existed has seen it all already.
  const [open, setOpen] = useState(() => !seen && !WAS_INSTALLED)
  const [index, setIndex] = useState(0)
  const close = () => {
    setSetting('hasSeenWelcome', true)
    setOpen(false)
  }
  const slides = desktop() ? SLIDES : SLIDES.filter((slide) => !('onlyDesktop' in slide))
  const slide = slides[index]
  const last = index === slides.length - 1

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('%@ of %@', index + 1, slides.length)}
      footer={
        <>
          <button className="pill" style={{ marginRight: 'auto' }} onClick={close}>
            {t('Skip')}
          </button>
          {index > 0 ? (
            <button className="pill" onClick={() => setIndex(index - 1)}>
              {t('Back')}
            </button>
          ) : null}
          <button className="pill pill-accent" onClick={() => (last ? close() : setIndex(index + 1))}>
            {last ? t('Start listening') : t('Next')}
          </button>
        </>
      }
    >
      <div className="welcome" key={slide.drawing}>
        <WelcomeDrawing name={slide.drawing} />
        <h2>{t(slide.title)}</h2>
        <p>{t(slide.text)}</p>
        {'link' in slide ? (
          <Link className="welcome__link" to={slide.link.to} onClick={close}>
            {t(slide.link.label)}
          </Link>
        ) : null}
        <div className="welcome__dots" aria-hidden="true">
          {slides.map((each, i) => (
            <span key={each.drawing} data-on={i === index || undefined} />
          ))}
        </div>
      </div>
    </Modal>
  )
}
