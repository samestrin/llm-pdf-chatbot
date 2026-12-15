// The backend is reached at same-origin `/api`; nginx and the Vite dev server
// proxy it (see nginx.conf and vite.config.ts).
import { modelHeaders, type ModelCredentials } from './modelAccess'

export const API_BASE = '/api'

export type Health = 'ok' | 'unreachable'

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  try {
    const res = await fetch(`${API_BASE}/health`, { signal })
    return res.ok ? 'ok' : 'unreachable'
  } catch (err) {
    if (signal?.aborted) throw err
    return 'unreachable'
  }
}

export interface PageFailure {
  page: number
  reason: string | null
  ocr_error: string | null
}

export interface DocumentStatus {
  state: 'queued' | 'processing' | 'ready' | 'failed'
  error: string | null
  pages_total: number
  pages_read: number
  pages_failed: number
  failures: PageFailure[]
}

export interface DocumentInfo {
  id: string
  filename: string
  pages: number
  size_bytes: number
  status: DocumentStatus
}

/** The document is still queued or being read, so answers do not use it yet. */
export function isIngesting(doc: DocumentInfo): boolean {
  return doc.status.state === 'queued' || doc.status.state === 'processing'
}

export interface Collection {
  id: number
  name: string
  /** The preset and embedding model the collection was built with; null for the server's own. */
  embedding_preset?: string | null
  embedding_model?: string | null
  /** The shared sample in a public demo: it can be read and asked, not changed. */
  read_only?: boolean
  documents: DocumentInfo[]
}

/** What the page may know of a preset: no base URL, gateway or key. */
export interface Preset {
  id: string
  label: string
  kind: 'key' | 'demo'
  chat_model: string
  /** The preset's own embedding model; null when it has none. In a public demo the
   * server embeds instead, with `PresetList.embedding_model`. */
  embedding_model: string | null
}

export interface PresetList {
  /** Whether every model call needs a demo code or the visitor's own key. */
  public_demo: boolean
  /** The public notice names it; null outside a public demo. */
  upload_ttl_minutes: number | null
  /** The model the server embeds every document and question with in a public demo,
   * whatever the preset; null outside one. Older backends do not send it. */
  embedding_model?: string | null
  presets: Preset[]
}

/** A preset's text models from `POST /models`, the default first. */
export interface ModelList {
  default: string
  models: string[]
  /** `text output not checked` when the provider's list carries no modality data. */
  note: string | null
}

/** Ask the server for the preset's model list with the visitor's key (headers only);
 * the server calls the provider, never the browser. Throws the detail on failure. */
export async function listModels(
  credentials: ModelCredentials,
  signal?: AbortSignal,
): Promise<ModelList> {
  const { preset, secret } = credentials
  const res = await fetch(`${API_BASE}/models`, {
    method: 'POST',
    headers: modelHeaders({ preset, secret }),
    signal,
  })
  if (!res.ok) throw new Error(await errorDetail(res))
  const body = await res.json()
  if (typeof body?.default !== 'string' || !Array.isArray(body.models)) {
    throw new Error('malformed model list')
  }
  return {
    default: body.default,
    models: body.models
      .map((m: { id?: unknown }) => m?.id)
      .filter((id: unknown): id is string => typeof id === 'string' && id !== ''),
    note: typeof body.note === 'string' ? body.note : null,
  }
}

export async function getPresets(signal?: AbortSignal): Promise<PresetList> {
  const res = await fetch(`${API_BASE}/presets`, { signal })
  if (!res.ok) throw new Error(await errorDetail(res))
  return res.json()
}

async function errorDetail(res: Response): Promise<string> {
  try {
    const body = await res.json()
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // not JSON; fall through
  }
  return `request failed (${res.status})`
}

export async function listCollections(signal?: AbortSignal): Promise<Collection[]> {
  const res = await fetch(`${API_BASE}/collections`, { signal })
  if (!res.ok) throw new Error(await errorDetail(res))
  return res.json()
}

/** The stored PDF, served inline by the server-generated document id. */
export function documentPdfUrl(id: string): string {
  return `${API_BASE}/documents/${encodeURIComponent(id)}/pdf`
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!res.ok) throw new Error(await errorDetail(res))
}

/** Delete an empty collection; the backend refuses one that still has documents (409). */
export async function deleteCollection(name: string): Promise<void> {
  const res = await fetch(`${API_BASE}/collections/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  })
  if (!res.ok) throw new Error(await errorDetail(res))
}

/** Upload with XHR, because fetch cannot report upload progress. The visitor's
 * credentials, when given, go as request headers only. */
export function uploadDocument(
  collection: string,
  file: File,
  onProgress: (fraction: number) => void,
  credentials?: ModelCredentials | null,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE}/collections/${encodeURIComponent(collection)}/documents`)
    if (credentials) {
      for (const [name, value] of Object.entries(modelHeaders(credentials))) {
        xhr.setRequestHeader(name, value)
      }
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      let detail = `upload failed (${xhr.status})`
      try {
        const body = JSON.parse(xhr.responseText)
        if (typeof body.detail === 'string') detail = body.detail
      } catch {
        // keep the generic message
      }
      reject(new Error(detail))
    }
    xhr.onerror = () => reject(new Error('upload failed: backend unreachable'))
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

// Chat stream contract (epic 04 plan, assumed from epic 03 T3/T6; check against
// the live backend when epic 03 closes): `POST /collections/{name}/chat` with
// `{question, mode}` answers with NDJSON, one event per line.
export interface CitedDocument {
  id: string
  filename: string
}

/** A rectangle on the page in PDF points, origin at the page's bottom-left. */
export interface QuoteBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface ClaimEvent {
  type: 'claim'
  text: string
  document: CitedDocument
  page: number
  chunk_id: string
  quote: string
  /** Where the quote is on the page, when the backend knows: drawn instead of a text search. */
  boxes?: QuoteBox[]
}

export interface Passage {
  document: CitedDocument
  page: number
  chunk_id: string
  text: string
}

export interface RefusalEvent {
  type: 'refusal'
  passages: Passage[]
}

export interface ErrorEvent {
  type: 'error'
  message: string
}

/** Deep mode only, before any claim: a sub-question and the pages its search found. */
export interface StepEvent {
  type: 'step'
  question: string
  pages: { document: CitedDocument; page: number }[]
}

export interface DoneEvent {
  type: 'done'
  mode: string
  /** Server-measured time of the model calls; older backends do not send it. */
  elapsed_ms?: number
  /** The preset label, `Demo code` for a demo code; older backends do not send it. */
  provider?: string
  model: string
  cost: number | null
}

export type ChatEvent = StepEvent | ClaimEvent | RefusalEvent | ErrorEvent | DoneEvent

/** `deep` has the reasoning model plan sub-questions and search for each. */
export type ChatMode = 'fast' | 'deep'

function parseEvent(line: string): ChatEvent {
  try {
    const event = JSON.parse(line)
    if (event && typeof event.type === 'string') return event
  } catch {
    // reported below
  }
  throw new Error('malformed answer stream')
}

/** Ask a question and yield the answer's events as they arrive. The visitor's
 * credentials, when given, go as request headers only. */
export async function* streamChat(
  collection: string,
  question: string,
  signal?: AbortSignal,
  mode: ChatMode = 'fast',
  credentials?: ModelCredentials | null,
): AsyncGenerator<ChatEvent> {
  const res = await fetch(`${API_BASE}/collections/${encodeURIComponent(collection)}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(credentials ? modelHeaders(credentials) : {}),
    },
    body: JSON.stringify({ question, mode }),
    signal,
  })
  if (!res.ok) throw new Error(await errorDetail(res))
  if (!res.body) throw new Error('the answer has no body')

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) yield parseEvent(line)
  }
  if (buffer.trim()) yield parseEvent(buffer)
}
