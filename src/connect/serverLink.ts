import type { SubsonicClient } from '@/api/subsonic'
import { fromBase64url, toBase64url, type Bytes } from './crypto'

/**
 * How devices signed in to one Navidrome account find each other: a private,
 * empty playlist in that account whose comment names the group's room and
 * the key for asking to be let in. It never holds the group's secret, which
 * only a linked device can hand over. Kultr doesn't show it among the
 * playlists (`SubsonicClient.getPlaylists` leaves it out).
 */

export const LINK_MARK = 'kultr-link:'
const LINK = /^kultr-link:1:([A-Za-z0-9_-]{43}):([A-Za-z0-9_-]{43})$/
const LINK_NAME = 'Kultr devices'

export interface ServerLink {
  playlistId: string
  room: string
  linkKey: Bytes
  created: string
}

/** The account's links, oldest first; the first one counts. */
export async function findLinks(client: SubsonicClient): Promise<ServerLink[]> {
  const me = client.credentials.username.toLowerCase()
  const links: ServerLink[] = []
  for (const playlist of await client.getEveryPlaylist()) {
    const match = LINK.exec(playlist.comment ?? '')
    // A Navidrome admin is shown everyone's playlists, this one's included.
    if (!match || (playlist.owner && playlist.owner.toLowerCase() !== me)) continue
    links.push({ playlistId: playlist.id, room: match[1], linkKey: fromBase64url(match[2]), created: playlist.created ?? '' })
  }
  return links.sort((a, b) => a.created.localeCompare(b.created) || a.playlistId.localeCompare(b.playlistId))
}

const commentFor = (room: string, linkKey: Bytes): string => `${LINK_MARK}1:${room}:${toBase64url(linkKey)}`

export async function writeLink(client: SubsonicClient, room: string, linkKey: Bytes, playlistId?: string): Promise<string> {
  let id = playlistId
  if (!id) {
    id = (await client.createPlaylist(LINK_NAME))?.id
    // Older servers don't say what they made.
    id ??= (await client.getEveryPlaylist()).find((playlist) => playlist.name === LINK_NAME && !playlist.comment)?.id
    if (!id) throw new Error('The server did not make the playlist')
  }
  await client.updatePlaylist({ playlistId: id, comment: commentFor(room, linkKey), public: false })
  return id
}
