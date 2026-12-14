/* RG-09: results that follow from your habits (sleep score, resting heart rate, HRV). They are
   context, not goals: neutral tiles, no target, no met/missed colour, not draggable, nothing
   to edit or delete. Each shows this week's average, a steady/better/worse word and last
   week's figure against your usual range. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatNumber } from '../../lib/format'
import { StatusPill } from '../ui'
import type { GoalResult } from './goalApi'

const FAMILY: Record<string, MetricKey> = { sleep_score: 'sleep', resting_heart_rate: 'heart', hrv: 'hrv' }

function Tile({ result }: { result: GoalResult }) {
  const color = METRIC_COLOR[FAMILY[result.key] ?? 'main']
  const unit = result.unit ? ` ${result.unit}` : ''
  const fmt = (v: number | null) => (v === null ? '–' : `${formatNumber(v, 0)}${unit}`)
  const usual =
    result.usual_low !== null && result.usual_high !== null ? ` · usual ${formatNumber(result.usual_low, 0)}–${formatNumber(result.usual_high, 0)}${unit}` : ''
  return (
    <li className="grid content-start gap-1.5 rounded-[14px] border border-border bg-surface-2 p-3.5">
      <div className="flex items-center gap-2 text-sm font-semibold text-fg-muted">
        <i aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ background: color.fill }} />
        {result.label}
      </div>
      {result.this_week === null ? (
        <div className="font-heading text-base font-bold text-fg">No data this week</div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <b className="font-heading text-[1.5rem] leading-tight tabular-nums">{fmt(result.this_week)}</b>
          {result.word && (
            <StatusPill status="neutral" icon={null}>
              {result.word}
            </StatusPill>
          )}
        </div>
      )}
      <div className="text-sm text-fg-muted tabular-nums">
        Last week {fmt(result.last_week)}
        {usual}
      </div>
    </li>
  )
}

export function Results({ results }: { results: GoalResult[] }) {
  if (results.length === 0) return null
  return (
    <section aria-labelledby="goal-results" className="@container grid gap-3">
      <div>
        <h2 id="goal-results" className="m-0 font-heading text-[1.25rem] leading-tight font-bold">
          Results
        </h2>
        <p className="m-0 mt-1 text-sm text-fg-muted">These follow from your habits. They aren't goals, so they aren't scored.</p>
      </div>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 @[576px]:grid-cols-3">
        {results.map((r) => (
          <Tile key={r.key} result={r} />
        ))}
      </ul>
    </section>
  )
}
