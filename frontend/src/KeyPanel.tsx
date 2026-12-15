import { useEffect, useId, useState, type Ref } from 'react'
import { listModels, type ModelList, type Preset } from './api'
import type { ModelCredentials, PresetKeys, StoredCredentials } from './modelAccess'

/** How long typing must pause before the key is used to fetch the model list. */
const MODEL_LIST_DELAY_MS = 300

type ModelListState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; list: ModelList }
  | { status: 'unavailable' }

/**
 * The key panel of a public demo, open at the top of the page as the demo shell has
 * it: the public notice, then a preset dropdown fed by `GET /presets`, the visitor's
 * own key or a demo code per provider, a remember box and a clear button. Every
 * change is saved as it is made (session storage, or local storage with "remember",
 * by the page); switching provider shows that provider's key, never another's. Each
 * key is sent only as a request header with its own preset; Clear wipes every key
 * from both stores.
 *
 * With the visitor's own key, a "Model" list below it holds the provider's models from
 * `POST /models`, the default pre-selected and marked "(recommended)", and a free-text
 * "Other model" field used instead when filled; the server answers with a typed model only
 * if the provider lists it. If the list cannot be read the field is shown alone, and only
 * the default (an empty field) can answer. The choice is held for the session only, never
 * stored, and is never offered with a demo code: that answers with the server's model.
 */
export default function KeyPanel({
  presets,
  notice,
  embeddingModel = null,
  stored,
  onSave,
  onClear,
  fieldRef,
  loadModels = listModels,
  onModelChange,
}: {
  presets: Preset[]
  /** The public notice, the panel's first line; no line when empty. */
  notice: string
  /** The model the server embeds every document and question with; null when none. */
  embeddingModel?: string | null
  stored: StoredCredentials | null
  /** Called on every change with the chosen preset and each preset's non-blank key. */
  onSave: (credentials: PresetKeys, remember: boolean) => void
  onClear: () => void
  /** The key field, so the page can send the visitor to it. */
  fieldRef?: Ref<HTMLInputElement>
  /** Fetches the preset's model list; `POST /models` unless a test gives its own. */
  loadModels?: (credentials: ModelCredentials, signal: AbortSignal) => Promise<ModelList>
  /** Called with the chosen model whenever it changes; null for the server's default. */
  onModelChange?: (model: string | null) => void
}) {
  const id = useId()
  // The stored preset if the server still offers it, else the first one.
  const [presetId, setPresetId] = useState(
    presets.find((p) => p.id === stored?.preset)?.id ?? presets[0]?.id ?? '',
  )
  // Each preset's key as typed, so switching provider and back keeps it.
  const [keys, setKeys] = useState<Record<string, string>>(stored?.keys ?? {})
  const [remember, setRemember] = useState(stored?.remember ?? false)
  const preset = presets.find((p) => p.id === presetId)
  const secret = keys[presetId] ?? ''
  // The last list answer, for the preset and key it was asked with; a stale one is ignored.
  const [fetched, setFetched] = useState<{ for: string; list: ModelList | null } | null>(null)
  // The model picked from the list, for the list it was picked from.
  const [picked, setPicked] = useState<{ for: string; model: string } | null>(null)
  const [otherModel, setOtherModel] = useState('')
  const pickable = preset?.kind === 'key' && secret.trim() !== ''
  const key = pickable ? secret.trim() : ''
  const listFor = `${presetId}\n${key}`
  const modelList: ModelListState = !key
    ? { status: 'idle' }
    : fetched?.for !== listFor
      ? { status: 'loading' }
      : fetched.list
        ? { status: 'ready', list: fetched.list }
        : { status: 'unavailable' }
  const listModel =
    modelList.status === 'ready'
      ? picked?.for === listFor
        ? picked.model
        : modelList.list.default
      : ''

  // Fill the list when the key is entered or the provider changed, once typing pauses.
  useEffect(() => {
    if (!key) return
    const asked = `${presetId}\n${key}`
    const controller = new AbortController()
    const timer = setTimeout(() => {
      loadModels({ preset: presetId, secret: key }, controller.signal).then(
        (list) => {
          if (!controller.signal.aborted) setFetched({ for: asked, list })
        },
        () => {
          if (!controller.signal.aborted) setFetched({ for: asked, list: null })
        },
      )
    }, MODEL_LIST_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [presetId, key, loadModels])

  // The typed model wins; else the list's choice; null (the server's default) otherwise.
  const choice = !pickable ? null : otherModel.trim() || listModel || null
  useEffect(() => {
    onModelChange?.(choice)
  }, [choice, onModelChange])

  function save(next: { preset?: string; keys?: Record<string, string>; remember?: boolean }) {
    const kept: Record<string, string> = {}
    for (const [id, value] of Object.entries(next.keys ?? keys)) {
      const key = value.trim()
      if (key) kept[id] = key
    }
    onSave({ preset: next.preset ?? presetId, keys: kept }, next.remember ?? remember)
  }

  function onPresetChange(next: string) {
    setPresetId(next)
    setOtherModel('')
    save({ preset: next })
  }

  function onSecretChange(value: string) {
    const next = { ...keys, [presetId]: value }
    setKeys(next)
    save({ keys: next })
  }

  function onRememberChange(next: boolean) {
    setRemember(next)
    save({ remember: next })
  }

  function onClearClick() {
    setKeys({})
    setRemember(false)
    setOtherModel('')
    onClear()
  }

  return (
    <section aria-label="Model access" className="panel key-panel">
      {notice && <p className="key-notice">{notice}</p>}
      <div className="key-row">
        <div className="key-field key-preset">
          <label htmlFor={`${id}-preset`}>Provider</label>
          <select
            id={`${id}-preset`}
            value={presetId}
            onChange={(e) => onPresetChange(e.target.value)}
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="key-field key-secret">
          <label htmlFor={`${id}-secret`}>
            {preset?.kind === 'demo' ? 'Demo code' : `${preset?.label ?? ''} API key`.trim()}
          </label>
          <input
            ref={fieldRef}
            id={`${id}-secret`}
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(e) => onSecretChange(e.target.value)}
          />
        </div>
        <label className="remember-field">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => onRememberChange(e.target.checked)}
          />{' '}
          Remember on this device
        </label>
        <button type="button" className="secondary" onClick={onClearClick}>
          Clear
        </button>
      </div>
      {pickable && (
        <ModelPicker
          id={id}
          providerLabel={preset?.label ?? 'the provider'}
          fallback={preset?.chat_model ?? ''}
          state={modelList}
          listModel={listModel}
          otherModel={otherModel}
          onListModel={(model) => setPicked({ for: listFor, model })}
          onOtherModel={setOtherModel}
        />
      )}
      {embeddingModel && (
        <p className="key-note">
          Your key or code only writes the answers. Documents and questions are embedded on the
          server with {embeddingModel}.
        </p>
      )}
    </section>
  )
}

function ModelPicker({
  id,
  providerLabel,
  fallback,
  state,
  listModel,
  otherModel,
  onListModel,
  onOtherModel,
}: {
  id: string
  providerLabel: string
  /** The preset's default, named when the list cannot be read. */
  fallback: string
  state: ModelListState
  listModel: string
  otherModel: string
  onListModel: (model: string) => void
  onOtherModel: (model: string) => void
}) {
  if (state.status === 'idle') return null
  if (state.status === 'loading') {
    return <p className="key-note">Loading {providerLabel}’s model list…</p>
  }
  const list = state.status === 'ready' ? state.list : null
  return (
    <>
      <div className="key-row">
        {list && (
          <div className="key-field key-model">
            <label htmlFor={`${id}-model`}>Model</label>
            <select
              id={`${id}-model`}
              value={listModel}
              onChange={(e) => onListModel(e.target.value)}
            >
              {list.models.map((m) => (
                <option key={m} value={m}>
                  {m === list.default ? `${m} (recommended)` : m}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="key-field key-other-model">
          <label htmlFor={`${id}-other-model`}>Other model</label>
          <input
            id={`${id}-other-model`}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={otherModel}
            onChange={(e) => onOtherModel(e.target.value)}
          />
        </div>
      </div>
      {!list && (
        <p className="key-note">
          Could not get {providerLabel}’s model list
          {fallback ? `, so answers use ${fallback} (recommended).` : '.'} A typed model is checked
          against that list, so it can be used only once the list can be read.
        </p>
      )}
      {list?.note && <p className="key-note">{list.note}</p>}
    </>
  )
}
