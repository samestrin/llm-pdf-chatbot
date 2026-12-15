import {
  deleteCollection,
  deleteDocument,
  getPresets,
  listCollections,
  listModels,
  streamChat,
  uploadDocument,
  type ChatEvent,
} from './api'

class FakeXhr {
  static last: FakeXhr
  upload: { onprogress?: (e: unknown) => void } = {}
  onload?: () => void
  onerror?: () => void
  status = 0
  responseText = ''
  method = ''
  url = ''
  headers: Record<string, string> = {}
  body: FormData | null = null
  constructor() {
    FakeXhr.last = this
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  send(body: FormData) {
    this.body = body
  }
}

describe('uploadDocument', () => {
  beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeXhr))
  afterEach(() => vi.unstubAllGlobals())

  const file = new File(['%PDF-'], 'a b.pdf', { type: 'application/pdf' })

  it('posts the file and reports progress fractions', async () => {
    const seen: number[] = []
    const done = uploadDocument('my docs', file, (f) => seen.push(f))
    const xhr = FakeXhr.last
    expect(xhr.method).toBe('POST')
    expect(xhr.url).toBe('/api/collections/my%20docs/documents')
    expect((xhr.body as FormData).get('file')).toBeInstanceOf(File)
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 })
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 })
    xhr.status = 201
    xhr.onload?.()
    await done
    expect(seen).toEqual([0.25, 1])
  })

  it('rejects with the backend detail', async () => {
    const done = uploadDocument('c', file, () => {})
    const xhr = FakeXhr.last
    xhr.status = 413
    xhr.responseText = JSON.stringify({ detail: 'file is larger than 50 MB' })
    xhr.onload?.()
    await expect(done).rejects.toThrow('file is larger than 50 MB')
  })

  it('rejects when the backend is unreachable', async () => {
    const done = uploadDocument('c', file, () => {})
    FakeXhr.last.onerror?.()
    await expect(done).rejects.toThrow(/unreachable/)
  })

  it('sends the visitor’s credentials as headers only, never in the URL or form', async () => {
    const done = uploadDocument('c', file, () => {}, { preset: 'openai', secret: 'sk-k' })
    const xhr = FakeXhr.last
    expect(xhr.headers).toEqual({ 'X-Model-Preset': 'openai', 'X-Model-Key': 'sk-k' })
    expect(xhr.url).not.toContain('sk-k')
    expect([...((xhr.body as FormData).entries())].flat()).not.toContain('sk-k')
    xhr.status = 201
    xhr.onload?.()
    await done
  })

  it('sends a demo code as X-Demo-Code', async () => {
    const done = uploadDocument('c', file, () => {}, { preset: 'demo', secret: 'code-1' })
    expect(FakeXhr.last.headers).toEqual({ 'X-Model-Preset': 'demo', 'X-Demo-Code': 'code-1' })
    FakeXhr.last.status = 201
    FakeXhr.last.onload?.()
    await done
  })

  it('sends no model headers without credentials', () => {
    void uploadDocument('c', file, () => {})
    expect(FakeXhr.last.headers).toEqual({})
  })
})

describe('uploadDocument progress guard', () => {
  beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeXhr))
  afterEach(() => vi.unstubAllGlobals())

  it('ignores progress events with no usable total', () => {
    const seen: number[] = []
    void uploadDocument('c', new File(['%PDF-'], 'a.pdf'), (f) => seen.push(f))
    const { onprogress } = FakeXhr.last.upload
    onprogress?.({ lengthComputable: false, loaded: 1, total: 0 })
    onprogress?.({ lengthComputable: true, loaded: 1, total: 0 })
    expect(seen).toEqual([])
  })
})

describe('listCollections and deleteDocument', () => {
  afterEach(() => vi.unstubAllGlobals())

  const stub = (res: Response) => vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(res)))

  it('returns the collections', async () => {
    stub(Response.json([{ id: 1, name: 'x', documents: [] }]))
    expect(await listCollections()).toEqual([{ id: 1, name: 'x', documents: [] }])
  })

  it('throws the JSON detail of an error', async () => {
    stub(Response.json({ detail: 'database unavailable' }, { status: 503 }))
    await expect(listCollections()).rejects.toThrow('database unavailable')
  })

  it('throws a generic message for a non-JSON error', async () => {
    stub(new Response('<html>', { status: 502 }))
    await expect(listCollections()).rejects.toThrow('request failed (502)')
  })

  it('deletes by id and surfaces failures', async () => {
    stub(new Response(null, { status: 204 }))
    await deleteDocument('a/b')
    expect(fetch).toHaveBeenCalledWith('/api/documents/a%2Fb', { method: 'DELETE' })
    stub(Response.json({ detail: 'document not found' }, { status: 404 }))
    await expect(deleteDocument('x')).rejects.toThrow('document not found')
  })
})

describe('streamChat', () => {
  afterEach(() => vi.unstubAllGlobals())

  function streamOf(...parts: string[]) {
    const enc = new TextEncoder()
    return new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of parts) c.enqueue(enc.encode(p))
        c.close()
      },
    })
  }

  async function collect(gen: AsyncIterable<ChatEvent>) {
    const out: ChatEvent[] = []
    for await (const e of gen) out.push(e)
    return out
  }

  it('posts the question and yields NDJSON events, even split across chunks', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          streamOf(
            '{"type":"claim","text":"A","document":{"id":"d","filename":"f.pdf"},',
            '"page":2,"chunk_id":"c","quote":"q"}\n\n{"type":"done","mode":"fast",',
            '"model":"m","cost":null}',
          ),
        ),
      ),
    )
    vi.stubGlobal('fetch', fetch)

    const events = await collect(streamChat('my docs', 'why?'))

    expect(fetch).toHaveBeenCalledWith('/api/collections/my%20docs/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'why?', mode: 'fast' }),
      signal: undefined,
    })
    expect(events).toEqual([
      {
        type: 'claim',
        text: 'A',
        document: { id: 'd', filename: 'f.pdf' },
        page: 2,
        chunk_id: 'c',
        quote: 'q',
      },
      { type: 'done', mode: 'fast', model: 'm', cost: null },
    ])
  })

  it('asks in deep mode when told to, and yields step events', async () => {
    const step = {
      type: 'step',
      question: 'How long is the lease?',
      pages: [{ document: { id: 'd', filename: 'f.pdf' }, page: 3 }],
    }
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(streamOf(`${JSON.stringify(step)}\n`))),
    )
    vi.stubGlobal('fetch', fetch)

    expect(await collect(streamChat('c', 'q', undefined, 'deep'))).toEqual([step])
    expect(fetch.mock.calls[0][1]?.body).toBe(JSON.stringify({ question: 'q', mode: 'deep' }))
  })

  it('throws the backend detail when the request is rejected', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ detail: 'bad mode' }, { status: 422 })))
    await expect(collect(streamChat('c', 'q'))).rejects.toThrow('bad mode')
  })

  it('throws on a line that is not an event', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(streamOf('not json\n'))))
    await expect(collect(streamChat('c', 'q'))).rejects.toThrow('malformed answer stream')
  })

  it('sends the visitor’s key only in the headers, never in the URL or body', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(streamOf('{"type":"done","mode":"fast","model":"m","cost":null}\n'))),
    )
    vi.stubGlobal('fetch', fetch)
    await collect(streamChat('c', 'q', undefined, 'fast', { preset: 'openai', secret: 'sk-k' }))
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/collections/c/chat')
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Model-Preset': 'openai',
      'X-Model-Key': 'sk-k',
    })
    expect(String(init?.body)).not.toContain('sk-k')
  })

  it('sends a typed model as X-Model-Name with the visitor’s key', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(streamOf('{"type":"done","mode":"fast","model":"m","cost":null}\n'))),
    )
    vi.stubGlobal('fetch', fetch)
    await collect(
      streamChat('c', 'q', undefined, 'fast', {
        preset: 'synthetic',
        secret: 'sk-k',
        model: 'syn:large:text',
      }),
    )
    expect(fetch.mock.calls[0][1]?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Model-Preset': 'synthetic',
      'X-Model-Key': 'sk-k',
      'X-Model-Name': 'syn:large:text',
    })
    expect(String(fetch.mock.calls[0][1]?.body)).not.toContain('syn:large:text')
  })

  it('sends a demo code as X-Demo-Code, never as X-Model-Key', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(new Response(streamOf('{"type":"done","mode":"fast","model":"m","cost":null}\n'))),
    )
    vi.stubGlobal('fetch', fetch)
    await collect(streamChat('c', 'q', undefined, 'fast', { preset: 'demo', secret: 'code-1' }))
    expect(fetch.mock.calls[0][1]?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Model-Preset': 'demo',
      'X-Demo-Code': 'code-1',
    })
  })
})

describe('listModels', () => {
  afterEach(() => vi.unstubAllGlobals())

  const body = {
    default: 'syn:small:text',
    models: [{ id: 'syn:small:text' }, { id: 'syn:large:text' }],
    note: null,
  }

  it('posts the preset and key as headers to /api/models and returns the list', async () => {
    const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(Response.json(body)),
    )
    vi.stubGlobal('fetch', fetch)
    expect(await listModels({ preset: 'synthetic', secret: 'sk-k' })).toEqual({
      default: 'syn:small:text',
      models: ['syn:small:text', 'syn:large:text'],
      note: null,
    })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/models')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'X-Model-Preset': 'synthetic', 'X-Model-Key': 'sk-k' })
    expect(init?.body).toBeUndefined()
  })

  it('throws the detail when the provider list cannot be read', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ detail: 'model_list_unavailable' }, { status: 502 })),
    )
    await expect(listModels({ preset: 'synthetic', secret: 'sk-k' })).rejects.toThrow(
      'model_list_unavailable',
    )
  })

  it('throws on an answer that is not a model list', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({})))
    await expect(listModels({ preset: 'synthetic', secret: 'sk-k' })).rejects.toThrow()
  })
})

describe('getPresets', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns the preset list the page builds its key panel from', async () => {
    const body = {
      public_demo: true,
      upload_ttl_minutes: 45,
      presets: [
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'key',
          chat_model: 'gpt-5-nano',
          embedding_model: 'text-embedding-3-small',
        },
      ],
    }
    const fetch = vi.fn(() => Promise.resolve(Response.json(body)))
    vi.stubGlobal('fetch', fetch)
    expect(await getPresets()).toEqual(body)
    expect(fetch).toHaveBeenCalledWith('/api/presets', { signal: undefined })
  })

  it('throws the JSON detail of an error', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ detail: 'database unavailable' }, { status: 503 })),
    )
    await expect(getPresets()).rejects.toThrow('database unavailable')
  })
})

describe('deleteCollection', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('deletes the named collection, with the name encoded', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal('fetch', fetch)
    await deleteCollection('a/b c')
    expect(fetch).toHaveBeenCalledWith('/api/collections/a%2Fb%20c', { method: 'DELETE' })
  })

  it('throws the detail when the collection is not empty', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ detail: 'collection is not empty' }, { status: 409 })),
    )
    await expect(deleteCollection('papers')).rejects.toThrow('collection is not empty')
  })
})
