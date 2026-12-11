import { language } from '@/i18n'
import type { Bytes } from './bytes'
import { openFile, renderEdit, type Opened } from './fileEditor'
import type { Span } from './plan'
import type { TagChanges } from './tags'

/** Opening and rendering songs in a worker, or here when a worker can't start. */

export type EditRequest =
  | { id: number; op: 'open'; language: string; bytes: Bytes; extension: string }
  | { id: number; op: 'render'; language: string; bytes: Bytes; extension: string; kept: Span[] | null; changes: TagChanges }

export type EditResponse =
  | { id: number; ok: true; opened: Opened }
  | { id: number; ok: true; output: Bytes; durationMs: number }
  | { id: number; ok: false; error: string }

let worker: Worker | null = null
let broken = false
let nextId = 0
const pending = new Map<number, { resolve: (value: EditResponse) => void; reject: (err: Error) => void }>()

function ensureWorker(): Worker | null {
  if (broken) return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./edit.worker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', (event: MessageEvent<EditResponse>) => {
      const entry = pending.get(event.data.id)
      if (!entry) return
      pending.delete(event.data.id)
      entry.resolve(event.data)
    })
    worker.addEventListener('error', () => {
      broken = true
      for (const entry of pending.values()) entry.reject(new Error('worker'))
      pending.clear()
      worker?.terminate()
      worker = null
    })
  } catch {
    broken = true
    return null
  }
  return worker
}

type Unsent<T> = T extends unknown ? Omit<T, 'id' | 'language'> : never

async function ask(request: Unsent<EditRequest>): Promise<EditResponse | null> {
  const instance = ensureWorker()
  if (!instance) return null
  const id = nextId++
  try {
    return await new Promise<EditResponse>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      // The bytes are copied, not handed over: the original is still needed for the backup.
      instance.postMessage({ ...request, id, language: language() } as EditRequest)
    })
  } catch {
    return null
  }
}

/** What the file is, what its tags say and how long it is. */
export async function openInBackground(bytes: Bytes, extension: string): Promise<Opened> {
  const answer = await ask({ op: 'open', bytes, extension })
  if (!answer) return openFile(bytes, extension)
  if (!answer.ok) throw new Error(answer.error)
  if (!('opened' in answer)) throw new Error('worker')
  return answer.opened
}

/** The edited file, and how long it plays, read back from the result. */
export async function renderInBackground(
  bytes: Bytes,
  extension: string,
  kept: Span[] | null,
  changes: TagChanges,
): Promise<{ output: Bytes; durationMs: number }> {
  const answer = await ask({ op: 'render', bytes, extension, kept, changes })
  if (!answer) {
    const output = renderEdit(bytes, extension, kept, changes)
    return { output, durationMs: openFile(output, extension).durationMs }
  }
  if (!answer.ok) throw new Error(answer.error)
  if (!('output' in answer)) throw new Error('worker')
  return { output: answer.output, durationMs: answer.durationMs }
}
