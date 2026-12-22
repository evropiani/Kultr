/**
 * Announcements from evropiani.com/announcements.json: news for the people
 * using the K apps (a new app, an update worth getting) that reaches them
 * without an update. The format is described in ANNOUNCEMENTS.md in the
 * Kultr_Website repository; every K app reads it the same way.
 */

/**
 * Where the file is read, in order: evropiani.com, and kultr.cc when that
 * can't answer. Both hold the same file with the same ids, so nothing shows
 * twice.
 */
export const ANNOUNCEMENTS_URLS = ['https://evropiani.com/announcements.json', 'https://kultr.cc/announcements.json']

/** The little of a fetch answer that `loadAnnouncements` needs. */
export interface FileAnswer {
  ok: boolean
  text(): Promise<string>
}

/**
 * The announcements from the first address that answers with a usable file.
 * An address that can't be reached, answers with an error or sends something
 * that isn't JSON is passed over for the next; null when none works.
 */
export async function loadAnnouncements(
  get: (url: string) => Promise<FileAnswer> = (url) => fetch(url, { cache: 'no-store' }),
  urls: readonly string[] = ANNOUNCEMENTS_URLS,
): Promise<Announcement[] | null> {
  for (const url of urls) {
    try {
      const response = await get(url)
      if (!response.ok) continue
      const all = parseAnnouncements(await response.text())
      if (all) return all
    } catch {
      /* offline, or this address is down: try the next */
    }
  }
  return null
}

export interface Announcement {
  /** Never reused: once closed, an id stays closed on that device, even if its text changes. */
  id: string
  title: string
  body: string
  /** Where the button goes; no button without one. */
  link?: string
  /** The button's label, "Open" without one. */
  button?: string
  /** The apps it is for ("Kultr", "KTube" …); every app without. */
  apps?: string[]
  /** "ios", "android", "web" or "desktop"; all of them without. */
  platforms?: string[]
  /** Only from this version on. */
  versionFrom?: string
  /** Only on versions lower than this. */
  versionBelow?: string
}

/** -1, 0 or 1, comparing "1.5.2" with "1.6" number by number; a missing number counts as 0. */
export function compareVersions(a: string, b: string): number {
  const numbers = (version: string) =>
    version
      .split('.')
      .filter(Boolean)
      .map((part) => Number(/\d+/.exec(part)?.[0] ?? 0))
  const x = numbers(a)
  const y = numbers(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const left = x[i] ?? 0
    const right = y[i] ?? 0
    if (left !== right) return left < right ? -1 : 1
  }
  return 0
}

/** An address with a scheme (https://, altstore://…), and not one that would run or show something as Kultr's own page. */
const isLink = (link: string): boolean =>
  /^[a-z][a-z0-9+.-]*:/i.test(link) && !/^(javascript|data|vbscript|blob|file|about|filesystem):/i.test(link)

/** Whether `item` is meant for `app` on `platform` at `version`. */
export function fits(item: Announcement, app: string, platform: string, version: string): boolean {
  const listed = (names: string[] | undefined, name: string) =>
    !names || names.some((one) => one.toLowerCase() === name.toLowerCase())
  if (!listed(item.apps, app) || !listed(item.platforms, platform)) return false
  if (item.versionFrom && compareVersions(version, item.versionFrom) < 0) return false
  if (item.versionBelow && compareVersions(version, item.versionBelow) >= 0) return false
  return true
}

/**
 * The announcements in `text`, in its order. One without an id or a title is
 * left out, and so is anything that isn't an object; null when `text` isn't
 * JSON at all.
 */
export function parseAnnouncements(text: string): Announcement[] | null {
  let root: unknown
  try {
    root = JSON.parse(text)
  } catch {
    return null
  }
  const items: unknown[] = Array.isArray(root)
    ? root
    : root && typeof root === 'object' && Array.isArray((root as { announcements?: unknown }).announcements)
      ? (root as { announcements: unknown[] }).announcements
      : []
  const word = (value: unknown): string | undefined => {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined
    const trimmed = String(value).trim()
    return trimmed || undefined
  }
  const result: Announcement[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const fields = item as Record<string, unknown>
    // A list, or one name on its own; an empty list means everyone.
    const names = (key: string): string[] | undefined => {
      const one = word(fields[key])
      if (one) return [one]
      const many = Array.isArray(fields[key]) ? (fields[key] as unknown[]).map(word).filter((name): name is string => !!name) : []
      return many.length ? many : undefined
    }
    const id = word(fields.id)
    const title = word(fields.title)
    if (!id || !title) continue
    const link = word(fields.link)
    result.push({
      id,
      title,
      body: word(fields.body) ?? '',
      link: link && isLink(link) ? link : undefined,
      button: word(fields.button),
      apps: names('apps'),
      platforms: names('platforms'),
      versionFrom: word(fields.versionFrom),
      versionBelow: word(fields.versionBelow),
    })
  }
  return result
}

/** The ones `app` on `platform` at `version` should show, in order, leaving out `closed`. */
export function waitingAnnouncements(
  all: Announcement[],
  closed: ReadonlySet<string>,
  app: string,
  platform: string,
  version: string,
): Announcement[] {
  return all.filter((item) => !closed.has(item.id) && fits(item, app, platform, version))
}
