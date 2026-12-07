/* Period comparison (this week vs. last week) — UI-only, built on the
   generic /api/trends endpoint the metrics layer already serves. No new
   backend logic, per the "Dashboard Refinement" phase scope.

   Each row keeps label, change bar and values together (rows cap at ~44rem,
   never stretched across the page). The bar is the % change on one shared
   scale; better = green, worse = neutral grey, both with words, since a
   slower week isn't an anomaly (red stays for genuine attention). */

import { useQueries, useQuery } from '@tanstack/react-query'
import { fetchTrend } from '../lib/api'
import { localDateKey } from '../lib/dates'
import { formatDuration } from '../lib/duration'
import { formatNumber } from '../lib/format'
import { makePin } from '../lib/pins'
import { Icon } from './icons'
import { Card, CardHead } from './ui'
import { addDays } from './vitals/chartMath'

type ComparisonMetric = {
  metric: string
  label: string
  higherIsBetter: boolean
  /** Daily totals still accumulate today, so their weeks end yesterday. */
  cumulative: boolean
  swatch: string
  /** Number only, so "was …" stays short. */
  format: (v: number) => string
  unit: string
}

const COMPARISON_METRICS: ComparisonMetric[] = [
  { metric: 'steps', label: 'Steps', higherIsBetter: true, cumulative: true, swatch: 'var(--c-steps)', format: (v) => formatNumber(v), unit: 'a day' },
  { metric: 'active_zone_minutes_total', label: 'Zone minutes', higherIsBetter: true, cumulative: true, swatch: 'var(--c-steps)', format: (v) => formatNumber(v), unit: 'min a day' },
  { metric: 'sedentary_minutes', label: 'Sitting time', higherIsBetter: false, cumulative: true, swatch: 'var(--rule-strong)', format: (v) => formatDuration(v), unit: 'a day' },
  { metric: 'resting_heart_rate_bpm', label: 'Resting heart rate', higherIsBetter: false, cumulative: false, swatch: 'var(--c-heart)', format: (v) => formatNumber(v, 1), unit: 'bpm' },
  { metric: 'heart_rate_variability_ms', label: 'HRV', higherIsBetter: true, cumulative: false, swatch: 'var(--c-hrv)', format: (v) => formatNumber(v), unit: 'ms' },
]

/** ±25% fills the bar; bigger changes are capped (and say so in the number). */
const SCALE_PCT = 25
/** Changes smaller than this read as "about the same". */
const SAME_PCT = 1

function average(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

/** Mean of the 7 days ending `end` and of the 7 before them (by date, so a
    missing day doesn't shift the windows). */
function weekVsWeek(points: { date: string; value: number }[], end: string) {
  const thisStart = addDays(end, -6)
  const lastStart = addDays(end, -13)
  const thisWeek = average(points.filter((p) => p.date >= thisStart && p.date <= end).map((p) => p.value))
  const lastWeek = average(points.filter((p) => p.date >= lastStart && p.date < thisStart).map((p) => p.value))
  return { thisWeek, lastWeek }
}

function ChangeBar({ pct, better }: { pct: number; better: boolean | null }) {
  const capped = Math.max(-SCALE_PCT, Math.min(SCALE_PCT, pct))
  const half = (Math.abs(capped) / SCALE_PCT) * 50
  const color = better === null ? 'var(--rule-strong)' : better ? 'var(--good)' : 'var(--fg-muted)'
  return (
    <div className="relative h-2.5 w-full min-w-16 rounded-full bg-track" aria-hidden="true">
      <span className="absolute -top-1 -bottom-1 left-1/2 w-px bg-rule-strong" />
      <span
        className="absolute top-0 bottom-0 rounded-full"
        style={{ background: color, width: `${Math.max(half, 1.5)}%`, left: capped >= 0 ? '50%' : `${50 - half}%` }}
      />
    </div>
  )
}

function ComparisonRow({ metric, label, higherIsBetter, cumulative, swatch, format, unit }: ComparisonMetric) {
  const { data, isLoading } = useQuery({
    queryKey: ['trend-comparison', metric],
    queryFn: () => fetchTrend(metric, 15),
  })
  const today = localDateKey()
  const end = cumulative ? addDays(today, -1) : today
  const { thisWeek, lastWeek } = weekVsWeek(Array.isArray(data?.points) ? data.points : [], end)

  const labelEl = (
    <span className="flex min-w-0 items-center gap-2 font-medium">
      <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: swatch }} />
      {label}
    </span>
  )

  if (thisWeek === null || lastWeek === null) {
    return (
      <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border py-3 last:border-0 sm:grid-cols-[8.5rem_1fr]">
        {labelEl}
        <span className="text-sm text-fg-muted">{isLoading ? 'Loading…' : 'Not enough history yet'}</span>
      </li>
    )
  }

  const pct = lastWeek === 0 ? 0 : ((thisWeek - lastWeek) / Math.abs(lastWeek)) * 100
  const same = Math.abs(pct) < SAME_PCT
  const better = same ? null : higherIsBetter ? pct > 0 : pct < 0
  const word = same ? 'about the same' : better ? 'better' : 'worse'
  const pctText = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${formatNumber(Math.abs(pct))}%`

  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-border py-3 last:border-0 sm:grid-cols-[8.5rem_minmax(4rem,1fr)_minmax(0,auto)]"
      data-metric={metric}
    >
      {labelEl}
      <div className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">
        <ChangeBar pct={pct} better={better} />
      </div>
      <div className="min-w-0 text-right sm:text-left">
        <div className="font-heading font-bold whitespace-nowrap">
          {format(thisWeek)} <span className="text-sm font-normal text-fg-muted">{unit}</span>
        </div>
        <div className="flex flex-wrap justify-end gap-x-2 text-sm text-fg-muted sm:justify-start">
          <span className={`whitespace-nowrap font-semibold ${better ? 'text-good-text' : 'text-fg'}`}>
            {!same && <Icon name={pct > 0 ? 'up' : 'down'} size={14} className="mr-0.5 inline align-[-2px]" />}
            {pctText} {word}
          </span>
          <span className="whitespace-nowrap">was {format(lastWeek)}</span>
        </div>
      </div>
    </li>
  )
}

export function PeriodComparison() {
  // Same queries as the rows (shared cache): the pin carries exactly the numbers shown.
  const trends = useQueries({
    queries: COMPARISON_METRICS.map((m) => ({ queryKey: ['trend-comparison', m.metric], queryFn: () => fetchTrend(m.metric, 15) })),
  })
  const today = localDateKey()
  const values: Record<string, string | null> = {}
  COMPARISON_METRICS.forEach((m, i) => {
    const pts = trends[i].data?.points
    const { thisWeek, lastWeek } = weekVsWeek(Array.isArray(pts) ? pts : [], m.cumulative ? addDays(today, -1) : today)
    if (thisWeek !== null && lastWeek !== null) values[m.label] = `${m.format(thisWeek)} this week, ${m.format(lastWeek)} last week (${m.unit})`
  })
  return (
    <Card as="section" aria-labelledby="week-vs-week-h">
      <CardHead
        id="week-vs-week-h"
        title="This week vs. last week"
        aside="7-day averages"
        ask={Object.keys(values).length ? makePin('This week vs. last week', values, { metric: 'week_comparison', range: '7-day averages' }) : undefined}
      />
      <ul className="m-0 max-w-[44rem] list-none p-0">
        {COMPARISON_METRICS.map((m) => (
          <ComparisonRow key={m.metric} {...m} />
        ))}
      </ul>
      <p className="mt-3 mb-0 text-sm text-fg-muted">
        Bars show the change, ±{SCALE_PCT}% at the ends. Step, zone and sitting weeks end yesterday, since today is still
        counting.
      </p>
    </Card>
  )
}
