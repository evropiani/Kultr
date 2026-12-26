import { API_VERSION, CLIENT_NAME, NetworkError } from './subsonic'
import { desktop } from '@/local/folders'
import { serverAddresses, spokenAddress } from '@/lib/serverAddress'
import { t } from '@/i18n'

/** A server that answered, before anybody signed in to it. */
export interface FoundServer {
  /** Its address, or empty when it has the page's own. */
  url: string
  type?: string
  version?: string
}

const PATIENCE_MS = 8_000

/**
 * Asks for nothing but a sign of life. Without a login every Subsonic server
 * refuses, and says what it is while it does.
 */
async function askAt(url: string, said = spokenAddress(url) || location.host): Promise<FoundServer> {
  const address = new URL(`${url}/rest/ping`, location.href)
  for (const [key, value] of Object.entries({ v: API_VERSION, c: CLIENT_NAME, f: 'json' })) address.searchParams.set(key, value)
  let response: Response
  try {
    response = await fetch(address, { signal: AbortSignal.timeout(PATIENCE_MS), credentials: 'omit', headers: { Accept: 'application/json' } })
  } catch (err) {
    throw new NetworkError(t('There’s no server at “%@”. Check the spelling, and that you’re on the right network.', said), err)
  }
  const body = await response
    .json()
    .then((payload: { 'subsonic-response'?: { type?: string; serverVersion?: string } }) => payload['subsonic-response'])
    .catch(() => undefined)
  if (body) return { url, type: body.type, version: body.serverVersion }
  if (!response.ok) throw new NetworkError(t('Something answers at “%@”, but not a music server (error %@).', said, String(response.status)))
  throw new NetworkError(t('Something answers at “%@”, but not a music server.', said))
}

/** Whether Navidrome has the same address as this page, as behind a reverse proxy. */
export const serverHere = (): Promise<FoundServer | null> => askAt('').catch(() => null)

/** The server at what was typed. Every address it can mean is asked at once, and the best that answers counts. */
export async function findServer(typed: string): Promise<FoundServer> {
  if (!typed.trim() && !desktop()) return askAt('')
  const http = Boolean(desktop()) || location.protocol === 'http:'
  const addresses = serverAddresses(typed, http)
  if (!addresses.length) throw new NetworkError(t('“%@” isn’t an address. It looks like music.example.com or 192.168.1.10:4533.', typed.trim()))
  if (!http && addresses[0].startsWith('http:') && !/^http:\/\/(?:localhost|127\.)/.test(addresses[0])) {
    throw new NetworkError(t('This page is on https, and browsers don’t let it reach a server on plain http. Use the server’s https address, or Kultr as an app.'))
  }
  const asked = addresses.map((address) => askAt(address, spokenAddress(typed.trim())).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))))
  let problem: Error | null = null
  for (const answer of asked) {
    const found = await answer
    if (!(found instanceof Error)) return found
    // "Not a music server" says more than "nobody there".
    if (!problem || (problem as NetworkError).cause !== undefined) problem = found
  }
  throw problem!
}
