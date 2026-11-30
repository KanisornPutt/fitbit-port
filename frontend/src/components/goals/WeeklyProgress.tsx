/* Daily progress toward a weekly total: one bar per day of the current
   week (Mon-Sun) with the running total against the weekly target. The
   week is open until Sunday, so a short total reads "in progress", not failed. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatDay } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import type { GoalDay } from './goalApi'

const WEEKDAY = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export function WeeklyProgress({
  daily,
  target,
  unit,
  family,
  todayKey,
}: {
  daily: GoalDay[]
  target: number
  unit: string
  family: MetricKey
  todayKey: string
}) {
  const color = METRIC_COLOR[family]
  const values = daily.map((d) => d.value ?? 0)
  const total = values.reduce((a, b) => a + b, 0)
  const peak = Math.max(...values, target / 7, 1) * 1.1
  const pace = target / 7
  const summary = `This week: ${formatNumber(total)} of ${formatNumber(target)} ${unit}. ${daily
    .map((d) => `${formatDay(d.date)} ${d.value === null ? 'no data' : formatNumber(d.value)}`)
    .join(', ')}.`

  return (
    <figure className="m-0 grid gap-2">
      <div role="img" aria-label={summary} className="relative h-24 pt-5">
        <div className="relative flex h-full items-end gap-1.5 border-b border-rule">
          {daily.map((d, i) => {
            const future = d.date > todayKey
            const h = d.value === null ? 0 : Math.max(3, (d.value / peak) * 100)
            return (
              <div key={d.date} className="flex h-full min-w-0 flex-1 items-end">
                <div
                  className="w-full rounded-t-[3px]"
                  title={`${formatDay(d.date)}: ${d.value === null ? (future ? 'upcoming' : 'no data') : `${formatNumber(d.value)} min`}`}
                  style={
                    d.value === null
                      ? { height: 3, background: 'var(--track)' }
                      : d.date === todayKey
                        ? { height: `${h}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                        : { height: `${h}%`, background: color.fill }
                  }
                />
                <span className="sr-only">{WEEKDAY[i]}</span>
              </div>
            )
          })}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink-text"
            style={{ bottom: `${(pace / peak) * 100}%` }}
          >
            <span className="absolute right-0 bottom-0.5 rounded bg-surface px-1 text-xs font-semibold text-ink-text">
              pace {formatNumber(pace, 0)}/day
            </span>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex gap-1.5 text-xs text-fg-muted">
        {daily.map((d, i) => (
          <span key={d.date} className={`min-w-0 flex-1 text-center ${d.date === todayKey ? 'font-bold text-fg' : ''}`}>
            {WEEKDAY[i]}
          </span>
        ))}
      </div>
      <figcaption className="m-0 text-sm text-fg-muted">
        <b className="font-semibold text-fg tabular-nums">{formatNumber(total)}</b> of{' '}
        <b className="font-semibold text-fg tabular-nums">{formatNumber(target)}</b> {unit.replace(' / week', '')} this week.
        Each day's bar is its share; the dashed line is an even pace.
      </figcaption>
    </figure>
  )
}
