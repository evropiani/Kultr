/**
 * Finding a song's file on the server's file connection (SFTP or WebDAV),
 * from the path Navidrome's own API gives an admin. A port of Kultr for
 * iOS's ServerPathFinder.
 */

export interface ServerLocation {
  /** The path Navidrome uses, and the library folder it is in (when Navidrome says). */
  path: string
  libraryPath?: string | null
  size?: number | null
}

/** What Kultr learned on the first save: the start of Navidrome's path and what it is on the connection. */
export interface LearnedPrefix {
  musicFolder: string
  serverPrefix?: string | null
  remotePrefix?: string | null
}

export function joinPath(folder: string, name: string): string {
  if (!folder) return name
  return folder.endsWith('/') ? folder + name : `${folder}/${name}`
}

export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/')
  if (slash < 0) return ''
  const parent = path.slice(0, slash)
  return !parent && path.startsWith('/') ? '/' : parent
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** A hidden name next to `path` for the copy being uploaded (Navidrome skips names starting with a dot). */
export function siblingPath(path: string, suffix: string): string {
  return joinPath(parentPath(path), `.${baseName(path)}.${suffix}`)
}

/** The path from the root of the server's disk, when it can be told. */
export function absolutePath(location: ServerLocation): string | null {
  if (location.path.startsWith('/')) return location.path
  if (!location.libraryPath) return null
  return joinPath(location.libraryPath, location.path)
}

/** The places to look, best first. */
export function pathCandidates(location: ServerLocation, connection: LearnedPrefix): string[] {
  const result: string[] = []
  const add = (path: string) => {
    const clean = path.replace(/\/{2,}/g, '/')
    if (clean && !result.includes(clean)) result.push(clean)
  }
  const absolute = absolutePath(location)
  const { serverPrefix, remotePrefix } = connection
  if (absolute && serverPrefix && remotePrefix != null && absolute.startsWith(serverPrefix)) {
    add(remotePrefix + absolute.slice(serverPrefix.length))
  }
  const folder = connection.musicFolder.trim()
  if (folder) {
    if (location.libraryPath && location.path.startsWith(location.libraryPath)) {
      add(joinPath(folder, location.path.slice(location.libraryPath.length).replace(/^\/+|\/+$/g, '')))
    } else if (!location.path.startsWith('/')) {
      add(joinPath(folder, location.path))
    }
  }
  const full = absolute ?? location.path
  if (full.startsWith('/')) add(full)
  // Without leading folders, down to "artist/album/file".
  const parts = full.split('/').filter(Boolean)
  for (let drop = 0; drop < parts.length - 1; drop++) {
    const rest = parts.slice(drop).join('/')
    add(rest)
    if (folder) add(joinPath(folder, rest))
  }
  return result
}

/** The part of both paths before what they share at the end, to use for the next songs. */
export function learnPrefix(serverPath: string, remotePath: string): { server: string; remote: string } | null {
  const server = serverPath.split('/')
  const remote = remotePath.split('/')
  let shared = 0
  while (shared < Math.min(server.length, remote.length) && server[server.length - 1 - shared] === remote[remote.length - 1 - shared]) shared++
  if (shared < 1) return null
  const prefix = (parts: string[], path: string) => {
    const joined = parts.slice(0, parts.length - shared).join('/')
    if (!joined) return path.startsWith('/') ? '/' : ''
    return joined + '/'
  }
  return { server: prefix(server, serverPath), remote: prefix(remote, remotePath) }
}
