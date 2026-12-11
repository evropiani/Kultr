import { setLanguage, type Language } from '@/i18n'
import { openFile, renderEdit } from './fileEditor'
import type { EditRequest, EditResponse } from './run'

/**
 * Opening and rendering a song in the background: a long FLAC is tens of
 * megabytes to walk through, which would stall the editor on the page.
 */

const ctx = self as unknown as {
  postMessage: (message: EditResponse, transfer?: Transferable[]) => void
  addEventListener: (type: 'message', listener: (event: MessageEvent<EditRequest>) => void) => void
}

ctx.addEventListener('message', (event) => {
  const request = event.data
  setLanguage(request.language as Language)
  try {
    if (request.op === 'open') {
      const opened = openFile(request.bytes, request.extension)
      ctx.postMessage({ id: request.id, ok: true, opened })
    } else {
      const output = renderEdit(request.bytes, request.extension, request.kept, request.changes)
      const checked = openFile(output, request.extension)
      ctx.postMessage({ id: request.id, ok: true, output, durationMs: checked.durationMs }, [output.buffer])
    }
  } catch (err) {
    ctx.postMessage({ id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
})
