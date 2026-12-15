import { createRef } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ModelList, Preset } from './api'
import KeyPanel from './KeyPanel'

const presets: Preset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'key',
    chat_model: 'gpt-5-nano',
    embedding_model: 'text-embedding-3-small',
  },
  {
    id: 'synthetic',
    label: 'Synthetic',
    kind: 'key',
    chat_model: 'hf:zai-org/GLM-5.3-Flash',
    embedding_model: null,
  },
  {
    id: 'demo',
    label: 'Demo code',
    kind: 'demo',
    chat_model: 'gpt-5-nano',
    embedding_model: 'text-embedding-3-small',
  },
]

const NOTICE = 'Public demo: do not upload private files. Uploads are deleted after 45 minutes.'

function setup(
  stored = null as null | {
    preset: string
    keys: Record<string, string>
    remember: boolean
  },
) {
  const onSave = vi.fn()
  const onClear = vi.fn()
  render(
    <KeyPanel presets={presets} notice={NOTICE} stored={stored} onSave={onSave} onClear={onClear} />,
  )
  return { onSave, onClear }
}

describe('KeyPanel', () => {
  it('is an open "Model access" section: the notice first, then the controls in the shell order', () => {
    setup()
    const panel = screen.getByRole('region', { name: 'Model access' })
    expect(panel.tagName).toBe('SECTION')
    expect(panel.firstElementChild).toHaveTextContent(NOTICE)
    expect(panel.firstElementChild).toHaveClass('key-notice')
    expect([...panel.querySelectorAll('select, input, button')]).toEqual([
      screen.getByLabelText('Provider'),
      screen.getByLabelText('OpenAI API key'),
      screen.getByLabelText('Remember on this device'),
      screen.getByRole('button', { name: 'Clear' }),
    ])
    // Saved as it is typed: no Save and no Close.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  })

  it('renders no notice row when the notice is empty', () => {
    render(<KeyPanel presets={presets} notice="" stored={null} onSave={() => {}} onClear={() => {}} />)
    expect(document.querySelector('.key-notice')).toBeNull()
  })

  it('lists the presets GET /presets gave it, by label', () => {
    setup()
    const select = screen.getByLabelText('Provider')
    expect(
      [...select.querySelectorAll('option')].map((o) => o.textContent),
    ).toEqual(['OpenAI', 'Synthetic', 'Demo code'])
  })

  it('asks for the provider’s API key for a key preset and a demo code for the demo preset', () => {
    setup()
    expect(screen.getByLabelText('OpenAI API key')).toBeInTheDocument()
    expect(screen.queryByLabelText('Demo code')).toBeNull()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'synthetic' } })
    expect(screen.getByLabelText('Synthetic API key')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    expect(screen.getByLabelText('Demo code')).toBeInTheDocument()
    expect(screen.queryByLabelText(/API key/)).toBeNull()
  })

  it('saves the trimmed secret with the chosen preset as it is typed', () => {
    const { onSave } = setup()
    fireEvent.change(screen.getByLabelText('OpenAI API key'), { target: { value: '  sk-k  ' } })
    expect(onSave).toHaveBeenLastCalledWith({ preset: 'openai', keys: { openai: 'sk-k' } }, false)
  })

  it('ticking remember saves again with remember on', () => {
    const { onSave } = setup()
    fireEvent.change(screen.getByLabelText('OpenAI API key'), { target: { value: 'sk-k' } })
    fireEvent.click(screen.getByLabelText('Remember on this device'))
    expect(onSave).toHaveBeenLastCalledWith({ preset: 'openai', keys: { openai: 'sk-k' } }, true)
  })

  it('switching preset saves the new choice and shows that preset’s saved key', () => {
    const { onSave } = setup({
      preset: 'demo',
      keys: { demo: 'demo-code', openai: 'sk-k' },
      remember: true,
    })
    expect(screen.getByLabelText('Demo code')).toHaveValue('demo-code')
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } })
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('sk-k')
    expect(onSave).toHaveBeenLastCalledWith(
      { preset: 'openai', keys: { demo: 'demo-code', openai: 'sk-k' } },
      true,
    )
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    expect(screen.getByLabelText('Demo code')).toHaveValue('demo-code')
  })

  it('switching to a preset with no saved key shows an empty field', () => {
    setup({ preset: 'demo', keys: { demo: 'demo-code' }, remember: false })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } })
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('')
  })

  it('keeps a typed code when switching away and back', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    fireEvent.change(screen.getByLabelText('Demo code'), { target: { value: 'demo-code' } })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } })
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    expect(screen.getByLabelText('Demo code')).toHaveValue('demo-code')
  })

  it('typing one preset’s key keeps every other preset’s key', () => {
    const { onSave } = setup({ preset: 'demo', keys: { demo: 'demo-code' }, remember: true })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } })
    fireEvent.change(screen.getByLabelText('OpenAI API key'), { target: { value: ' sk-k ' } })
    expect(onSave).toHaveBeenLastCalledWith(
      { preset: 'openai', keys: { demo: 'demo-code', openai: 'sk-k' } },
      true,
    )
  })

  it('never saves a blank secret as a key', () => {
    const { onSave } = setup()
    fireEvent.change(screen.getByLabelText('OpenAI API key'), { target: { value: '   ' } })
    expect(onSave).toHaveBeenLastCalledWith({ preset: 'openai', keys: {} }, false)
  })

  it('starts from the stored credentials, with the key not shown as plain text', () => {
    setup({ preset: 'demo', keys: { demo: 'demo-code' }, remember: true })
    expect(screen.getByLabelText('Provider')).toHaveValue('demo')
    const field = screen.getByLabelText('Demo code')
    expect(field).toHaveValue('demo-code')
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByLabelText('Remember on this device')).toBeChecked()
  })

  it('a stored preset the server no longer offers falls back to the first one', () => {
    const { onSave } = setup({ preset: 'gone', keys: { gone: 'old-key' }, remember: false })
    expect(screen.getByLabelText('Provider')).toHaveValue('openai')
    fireEvent.change(screen.getByLabelText('OpenAI API key'), { target: { value: 'sk-k' } })
    expect(onSave).toHaveBeenLastCalledWith(
      { preset: 'openai', keys: { gone: 'old-key', openai: 'sk-k' } },
      false,
    )
  })

  it('clear empties the field and reports the clear', () => {
    const { onClear } = setup({
      preset: 'openai',
      keys: { openai: 'sk-k', demo: 'demo-code' },
      remember: true,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('OpenAI API key')).toHaveValue('')
    expect(screen.getByLabelText('Remember on this device')).not.toBeChecked()
    // Every preset's key is gone, not just the active one's.
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    expect(screen.getByLabelText('Demo code')).toHaveValue('')
  })

  it('emptying a preset’s field forgets that key and keeps the others', () => {
    const { onSave } = setup({
      preset: 'demo',
      keys: { demo: 'demo-code', openai: 'sk-k' },
      remember: false,
    })
    fireEvent.change(screen.getByLabelText('Demo code'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'openai' } })
    expect(onSave).toHaveBeenLastCalledWith({ preset: 'openai', keys: { openai: 'sk-k' } }, false)
  })

  it('never says a preset cannot take uploads: the server embeds for every preset', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'synthetic' } })
    expect(screen.queryByText(/no embedding model|cannot take uploads/)).toBeNull()
  })

  it('says the key only writes answers, and names the server’s embedding model', () => {
    render(
      <KeyPanel
        presets={presets}
        embeddingModel="demo-embedding"
        notice={NOTICE}
        stored={null}
        onSave={() => {}}
        onClear={() => {}}
      />,
    )
    expect(
      screen.getByText(
        'Your key or code only writes the answers. Documents and questions are embedded on the server with demo-embedding.',
      ),
    ).toBeInTheDocument()
  })

  it('hands the page its key field, so the page can focus it', () => {
    const ref = createRef<HTMLInputElement>()
    render(
      <KeyPanel
        presets={presets}
        notice={NOTICE}
        stored={null}
        onSave={() => {}}
        onClear={() => {}}
        fieldRef={ref}
      />,
    )
    expect(ref.current).toBe(screen.getByLabelText('OpenAI API key'))
  })
})

describe('KeyPanel model picker', () => {
  const SYNTHETIC: ModelList = {
    default: 'syn:small:text',
    models: ['syn:small:text', 'syn:large:text'],
    note: null,
  }

  function picker(
    stored: { preset: string; keys: Record<string, string>; remember: boolean } | null,
    loadModels: (preset: string) => Promise<ModelList> = () => Promise.resolve(SYNTHETIC),
  ) {
    const load = vi.fn((credentials: { preset: string; secret: string }) =>
      loadModels(credentials.preset),
    )
    const onModelChange = vi.fn()
    render(
      <KeyPanel
        presets={[{ ...presets[1], chat_model: 'syn:small:text' }, presets[0], presets[2]]}
        notice={NOTICE}
        stored={stored}
        onSave={() => {}}
        onClear={() => {}}
        loadModels={load}
        onModelChange={onModelChange}
      />,
    )
    return { load, onModelChange }
  }

  it('shows no picker before a key is entered', () => {
    const { load } = picker(null)
    expect(screen.queryByLabelText('Model')).toBeNull()
    expect(screen.queryByLabelText('Other model')).toBeNull()
    expect(load).not.toHaveBeenCalled()
  })

  it('pre-selects the default and marks it "(recommended)"', async () => {
    const { load, onModelChange } = picker({
      preset: 'synthetic',
      keys: { synthetic: 'sk-k' },
      remember: false,
    })
    const list = await screen.findByLabelText('Model')
    expect(load).toHaveBeenLastCalledWith({ preset: 'synthetic', secret: 'sk-k' }, expect.anything())
    expect(list).toHaveValue('syn:small:text')
    expect([...list.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'syn:small:text (recommended)',
      'syn:large:text',
    ])
    expect(screen.getByLabelText('Other model')).toHaveValue('')
    expect(onModelChange).toHaveBeenLastCalledWith('syn:small:text')
  })

  it('fills the list when a key is typed, and reports a model picked from it', async () => {
    const { load, onModelChange } = picker(null)
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'synthetic' } })
    fireEvent.change(screen.getByLabelText('Synthetic API key'), { target: { value: ' sk-k ' } })
    const list = await screen.findByLabelText('Model')
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenLastCalledWith({ preset: 'synthetic', secret: 'sk-k' }, expect.anything())
    fireEvent.change(list, { target: { value: 'syn:large:text' } })
    expect(onModelChange).toHaveBeenLastCalledWith('syn:large:text')
  })

  it('a typed other model is used instead of the list', async () => {
    const { onModelChange } = picker({
      preset: 'synthetic',
      keys: { synthetic: 'sk-k' },
      remember: false,
    })
    await screen.findByLabelText('Model')
    fireEvent.change(screen.getByLabelText('Other model'), {
      target: { value: '  my-org/custom  ' },
    })
    expect(onModelChange).toHaveBeenLastCalledWith('my-org/custom')
    fireEvent.change(screen.getByLabelText('Other model'), { target: { value: '' } })
    expect(onModelChange).toHaveBeenLastCalledWith('syn:small:text')
  })

  it('shows the free-text field alone, with the default named, when POST /models fails', async () => {
    const { onModelChange } = picker(
      { preset: 'synthetic', keys: { synthetic: 'sk-k' }, remember: false },
      () => Promise.reject(new Error('model_list_unavailable')),
    )
    const other = await screen.findByLabelText('Other model')
    expect(screen.queryByLabelText('Model')).toBeNull()
    // Never invites a typed model the server would refuse: without a list, only the default answers.
    expect(
      screen.getByText(
        'Could not get Synthetic’s model list, so answers use syn:small:text (recommended). A typed model is checked against that list, so it can be used only once the list can be read.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Type a model, or leave the field empty/)).toBeNull()
    // Empty: the server's default.
    expect(onModelChange).toHaveBeenLastCalledWith(null)
    fireEvent.change(other, { target: { value: 'syn:large:text' } })
    expect(onModelChange).toHaveBeenLastCalledWith('syn:large:text')
  })

  it('shows the provider’s note when its list carries no modality data', async () => {
    picker({ preset: 'synthetic', keys: { synthetic: 'sk-k' }, remember: false }, () =>
      Promise.resolve({ ...SYNTHETIC, note: 'text output not checked' }),
    )
    expect(await screen.findByText('text output not checked')).toBeInTheDocument()
  })

  it('hides the picker with a demo code and never asks for a list', async () => {
    const { load, onModelChange } = picker({
      preset: 'demo',
      keys: { demo: 'demo-code', synthetic: 'sk-k' },
      remember: false,
    })
    // Long enough for a list request to have gone out.
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(load).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Model')).toBeNull()
    expect(screen.queryByLabelText('Other model')).toBeNull()
    expect(onModelChange).toHaveBeenLastCalledWith(null)
  })

  it('switching from a key to a demo code hides the picker and drops the choice', async () => {
    const { onModelChange } = picker({
      preset: 'synthetic',
      keys: { synthetic: 'sk-k', demo: 'demo-code' },
      remember: false,
    })
    fireEvent.change(await screen.findByLabelText('Model'), {
      target: { value: 'syn:large:text' },
    })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'demo' } })
    await waitFor(() => expect(screen.queryByLabelText('Model')).toBeNull())
    expect(screen.queryByLabelText('Other model')).toBeNull()
    expect(onModelChange).toHaveBeenLastCalledWith(null)
  })
})
