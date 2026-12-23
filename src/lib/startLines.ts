import { t } from '@/i18n'

/** What the button on the start screen can say. */
export const startLines = (): string[] => [
  t('Let’s listen'),
  t('Press play'),
  t('Turn it up'),
  t('Drop the needle'),
  t('Just one more song'),
  t('Start the show'),
  t('Make some noise'),
  t('Feed your ears'),
  t('What’s the mood today?'),
  t('Let the music in'),
  t('Headphones on'),
  t('Your music missed you'),
  t('Bring the bass'),
  t('Dance like nobody’s home'),
  t('Back to the good stuff'),
  t('Find your rhythm'),
  t('Hit it!'),
  t('Wake the neighbours'),
  t('Volume up, world off'),
  t('Take me to the music'),
]

/** One of `count` lines at random, but never `last`, the one shown before. */
export function pickLine(count: number, last: number | null, random: () => number = Math.random): number {
  if (last === null || !Number.isInteger(last) || last < 0 || last >= count) return Math.floor(random() * count)
  const pick = Math.floor(random() * (count - 1))
  return pick >= last ? pick + 1 : pick
}
