/**
 * What somebody types as their server's address, and where that may lead.
 * The same in Kultr for iOS and Android.
 */

/** Navidrome's own port, for an address without one. */
const PORT = 4533

/**
 * The addresses to try, best first. With a scheme there is only the one;
 * without, https comes first, and plain http only where Kultr may use it (a
 * page on https can't). Copied from the browser, the address of Navidrome's
 * own page leads to the server too.
 */
export function serverAddresses(typed: string, http: boolean): string[] {
  const text = typed
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\/app$/, '')
    .replace(/\/+$/, '')
  if (!text) return []
  const scheme = /^(https?):\/\/+/i.exec(text)
  const rest = scheme ? text.slice(scheme[0].length) : text
  // No spaces, nothing that is another kind of address, and a host in front.
  if (!/^[^\s/:@]+(?::\d{1,5})?(?:\/[^\s]*)?$|^\[[0-9a-f:.]+\](?::\d{1,5})?(?:\/[^\s]*)?$/i.test(rest)) return []
  if (scheme) return [`${scheme[1].toLowerCase()}://${rest}`]
  const [host, ...path] = rest.split('/')
  const addresses = [`https://${rest}`]
  if (http) {
    addresses.push(`http://${rest}`)
    if (!/:\d+$/.test(host)) addresses.push(`http://${[`${host}:${PORT}`, ...path].join('/')}`)
  }
  return addresses
}

/** An address as people say it: without the scheme, and the port only when it was given. */
export const spokenAddress = (url: string): string => url.replace(/^https?:\/\//i, '').replace(/\/+$/, '')

/** "Navidrome, version 0.58.0", from what a server says about itself. */
export function serverKind(type: string | undefined): string {
  if (!type) return 'Subsonic'
  return type.charAt(0).toUpperCase() + type.slice(1)
}

/** "0.58.0 (9dbe0c18)" is for developers; people know the first part. */
export const serverVersion = (version: string | undefined): string => (version ?? '').trim().split(/[\s(]/)[0]

/** Whether what is said to `url` can be read on the way there. */
export const isPlain = (url: string): boolean => /^http:\/\//i.test(url) && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(url)
