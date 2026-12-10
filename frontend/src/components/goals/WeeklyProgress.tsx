/* Daily progress toward a weekly total: one bar per day of the current
   week (Mon-Sun) with the running total against the weekly target. The
   week is open until Sunday, so a short total reads "in progress", not failed. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatDay } from '../../lib/dates'
import { formatDuration, formatDurationWords, weeklyToDaily } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import type { GoalDay } from './goalApi'

const WEEKDAY = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export function WeeklyProgress({
  daily,
  target,
  unit,
  family,
  todayKey,
  duration = false,
}: {
  daily: GoalDay[]
  target: number
  unit: string
  family: MetricKey
  todayKey: string
  /** Values are minutes: show "2h 30m" and a per-day pace in plain words. */
  duration?: boolean
}) {
  const fmt = (v: number) => (duration ? formatDuration(v) : formatNumber(v))
  const color = METRIC_COLOR[family]
  const values = daily.map((d) => d.value ?? 0)
  const total = values.reduce((a, b) => a + b, 0)
  const peak = Math.max(...values, target / 7, 1) * 1.1
  const pace = target / 7
  const todayValue = daily.find((d) => d.date === todayKey)?.value ?? null
  const summary = `This week: ${fmt(total)} of ${fmt(target)}${duration ? '' : ` ${unit}`}. ${daily
    .map((d) => `${formatDay(d.date)} ${d.value === null ? 'no data' : fmt(d.value)}`)
    .join(', ')}.`

  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div role="img" aria-label={summary} className="relative h-24 pt-5">
        <div className="relative flex h-full items-end gap-1.5 border-b border-rule">
          {daily.map((d, i) => {
            const future = d.date > todayKey
            const h = d.value === null ? 0 : Math.max(3, (d.value / peak) * 100)
            return (
              <div key={d.date} className="flex h-full min-w-0 flex-1 items-end">
                <div
                  className="w-full rounded-t-[3px]"
                  title={`${formatDay(d.date)}: ${d.value === null ? (future ? 'upcoming' : 'no data') : fmt(d.value)}`}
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
              pace {duration ? `${formatDuration(pace)}/day` : `${formatNumber(pace, 0)}/day`}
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
        <b className="font-semibold text-fg tabular-nums">{fmt(total)}</b> of{' '}
        <b className="font-semibold text-fg tabular-nums">{fmt(target)}</b>
        {duration ? '' : ` ${unit.replace(' / week', '')}`} this week.
        Each day's bar is its share; the dashed line is an even pace
        {duration && ` of about ${formatDurationWords(weeklyToDaily(target))} a day`}.
        {duration && todayValue !== null && ` Today so far: ${formatDurationWords(todayValue)}.`}
      </figcaption>
    </figure>
  )
}
