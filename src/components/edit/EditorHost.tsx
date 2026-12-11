import { lazy, Suspense, useEffect } from 'react'
import { editingBridge, useEditing } from '@/edit/center'
import { useAuth } from '@/store/auth'

// Loaded the first time one opens: the web version never needs them.
const SongEditor = lazy(() => import('./SongEditor').then((module) => ({ default: module.SongEditor })))
const AlbumEditor = lazy(() => import('./AlbumEditor').then((module) => ({ default: module.AlbumEditor })))

/**
 * The song and album editors, over everything else. Only the desktop app
 * has them; it also checks whether the account is an admin on each server.
 */
export function EditorHost() {
  const song = useEditing((state) => state.song)
  const album = useEditing((state) => state.album)
  const close = useEditing((state) => state.close)
  const activeId = useAuth((state) => state.activeId)
  const status = useAuth((state) => state.status)

  useEffect(() => {
    if (editingBridge() && status === 'connected') void useEditing.getState().refreshAdmin()
  }, [activeId, status])

  if (!editingBridge() || (!song && !album)) return null
  return (
    <Suspense fallback={null}>
      {song ? <SongEditor key={song.id} song={song} onClose={close} /> : null}
      {!song && album ? <AlbumEditor key={album.album.id} edit={album} onClose={close} /> : null}
    </Suspense>
  )
}
