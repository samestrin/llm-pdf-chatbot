import type { DoneEvent } from './api'

/** Whether the backend priced the answer; `null` means it could not, which is not 0. */
export function isKnownCost(cost: number | null): cost is number {
  return cost !== null && Number.isFinite(cost) && cost >= 0
}

/** A cost in US dollars; `null` means the backend could not price the answer, which is not 0. */
export function formatCost(cost: number | null): string {
  if (!isKnownCost(cost)) return 'cost unknown'
  if (cost === 0) return '$0'
  if (cost < 0.0001) return 'under $0.0001'
  // Answers cost fractions of a cent: keep four significant digits, no float noise.
  return `$${Number(cost.toPrecision(4))}`
}

/** The server's `elapsed_ms`: one decimal under 10 s, whole seconds from 10 s, `under 1 s`
 * below one. The page never times an answer itself. */
export function formatElapsed(ms: number): string {
  if (ms < 1000) return 'under 1 s'
  const tenths = Math.round(ms / 100) / 10
  return tenths < 10 ? `${tenths.toFixed(1)} s` : `${Math.round(ms / 1000)} s`
}

/** The details line of a finished answer: `Answered in <N> s · <provider> · <model>`, and
 * its cost when the cost is known. A backend that sends no time keeps `<mode> · <model>`. */
export default function AnswerMeta({ done }: { done: DoneEvent }) {
  const lead =
    typeof done.elapsed_ms === 'number' && Number.isFinite(done.elapsed_ms)
      ? [`Answered in ${formatElapsed(done.elapsed_ms)}`, done.provider]
      : [done.mode]
  const parts = [...lead, done.model].filter(Boolean)
  if (isKnownCost(done.cost)) parts.push(formatCost(done.cost))
  return (
    <p aria-label="Answer details" className="answer-meta">
      {parts.join(' · ')}
    </p>
  )
}
