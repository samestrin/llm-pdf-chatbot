import { render, screen } from '@testing-library/react'
import AnswerMeta, { formatCost, formatElapsed } from './AnswerMeta'

describe('formatCost', () => {
  it('never shows an unknown cost as 0', () => {
    expect(formatCost(null)).toBe('cost unknown')
    expect(formatCost(Number.NaN)).toBe('cost unknown')
    expect(formatCost(-1)).toBe('cost unknown')
  })

  it('shows a real zero, tiny costs and fractions of a cent', () => {
    expect(formatCost(0)).toBe('$0')
    expect(formatCost(0.00000012)).toBe('under $0.0001')
    expect(formatCost(0.0021)).toBe('$0.0021')
    expect(formatCost(0.1 + 0.2)).toBe('$0.3')
    expect(formatCost(1.23456)).toBe('$1.235')
  })
})

describe('formatElapsed', () => {
  // Shared spec 1: one decimal under 10 s, whole seconds above, `under 1 s` below one.
  it.each([
    [0, 'under 1 s'],
    [999, 'under 1 s'],
    [1000, '1.0 s'],
    [9440, '9.4 s'],
    [9960, '10 s'],
    [28499, '28 s'],
    [28500, '29 s'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatElapsed(ms)).toBe(text)
  })
})

describe('AnswerMeta', () => {
  const answered = (elapsed_ms: number, cost: number | null, provider = 'Synthetic') => ({
    type: 'done' as const,
    mode: 'fast',
    elapsed_ms,
    provider,
    model: 'syn:small:text',
    cost,
  })

  it('reads the shared-spec line with the cost appended', () => {
    render(<AnswerMeta done={answered(9000, 0.0004)} />)
    expect(screen.getByLabelText('Answer details').textContent).toBe(
      'Answered in 9.0 s · Synthetic · syn:small:text · $0.0004',
    )
  })

  it('leaves an unknown cost out of the line', () => {
    render(<AnswerMeta done={answered(28000, null)} />)
    expect(screen.getByLabelText('Answer details').textContent).toBe(
      'Answered in 28 s · Synthetic · syn:small:text',
    )
  })

  it('reads all three time formats', () => {
    const { rerender } = render(<AnswerMeta done={answered(400, null)} />)
    const meta = () => screen.getByLabelText('Answer details').textContent
    expect(meta()).toBe('Answered in under 1 s · Synthetic · syn:small:text')
    rerender(<AnswerMeta done={answered(1530, null)} />)
    expect(meta()).toBe('Answered in 1.5 s · Synthetic · syn:small:text')
    rerender(<AnswerMeta done={answered(12_400, 0)} />)
    expect(meta()).toBe('Answered in 12 s · Synthetic · syn:small:text · $0')
  })

  it('names Demo code as the provider with the model the gateway used', () => {
    render(
      <AnswerMeta
        done={{ ...answered(2100, null, 'Demo code'), model: 'hf:zai-org/GLM-4.7-Flash' }}
      />,
    )
    expect(screen.getByLabelText('Answer details').textContent).toBe(
      'Answered in 2.1 s · Demo code · hf:zai-org/GLM-4.7-Flash',
    )
  })


  it('keeps mode and model for a backend that sends no time, and no cost when it is unknown', () => {
    render(<AnswerMeta done={{ type: 'done', mode: 'fast', model: '<b>m</b>', cost: null }} />)
    const meta = screen.getByLabelText('Answer details')
    expect(meta.textContent).toBe('fast · <b>m</b>')
    expect(meta).not.toHaveTextContent('cost unknown')
    expect(meta.querySelector('b')).toBeNull()
  })

  it('shows a known cost, a real zero included', () => {
    const { rerender } = render(
      <AnswerMeta done={{ type: 'done', mode: 'fast', model: 'm', cost: 0.0021 }} />,
    )
    expect(screen.getByLabelText('Answer details').textContent).toBe('fast · m · $0.0021')
    rerender(<AnswerMeta done={{ type: 'done', mode: 'fast', model: 'm', cost: 0 }} />)
    expect(screen.getByLabelText('Answer details').textContent).toBe('fast · m · $0')
  })
})
