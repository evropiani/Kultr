import type { OfflineTrack } from '@/db'
import type { DirectoryHandle } from '@/lib/filesystem'

/**
 * Up to 1.23.1 every download was a file in the folder itself. This puts them
 * into their album folders, where new ones go: they are moved, never fetched
 * again. Only the desktop app can move a file.
 *
 * `nameOf` gives a download's new name, or null when nothing is known of it;
 * that one stays where it is, and so does one that can't be moved. Both play
 * on as before. Answers how many were moved and how many could not be.
 */
export async function moveIntoAlbums(
  folder: DirectoryHandle,
  rows: OfflineTrack[],
  nameOf: (row: OfflineTrack) => string | null | Promise<string | null>,
  save: (row: OfflineTrack) => Promise<void>,
): Promise<{ moved: number; failed: number }> {
  let moved = 0
  let failed = 0
  if (!folder.whole) return { moved, failed }
  // Two entries can share one file: a song that got a new id on the server.
  const went = new Map<string, string>()
  for (const row of rows) {
    if (row.destination !== 'folder' || !row.fileName || row.fileName.includes('/')) continue
    try {
      let name = went.get(row.fileName) ?? null
      if (!name) {
        name = await nameOf(row)
        if (!name) continue
        await folder.whole.move(row.fileName, name)
        went.set(row.fileName, name)
        moved++
      }
      await save({ ...row, fileName: name })
    } catch {
      failed++
    }
  }
  return { moved, failed }
}
