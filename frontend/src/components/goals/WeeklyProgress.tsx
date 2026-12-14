/* Daily progress toward a weekly total: one bar per day of the current
   week (Mon-Sun) with the running total against the weekly target. The
   week is open until Sunday, so a short total reads "in progress", not failed. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatDay } from '../../lib/dates'
import { formatDuration, formatDurationWords, weeklyToDaily } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import type { GoalDay } from './goalApi'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { useMeasuredWidth } from '../vitals/chartMath'
import { columnAnchorX, PLOT_TOP, PLOT_H } from './barColumns'

const WEEKDAY = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const GAP = 6

export function WeeklyProgress({
  daily,
  target,
  unit,
  family,
  todayKey,
  duration = false,
  period = 'this',
}: {
  daily: GoalDay[]
  target: number
  unit: string
  family: MetricKey
  todayKey: string
  /** Values are minutes: show "2h 30m" and a per-day pace in plain words. */
  duration?: boolean
  /** 'last' for a finished week (the Goals card's "Last week" tab): no today, no "so far". */
  period?: 'this' | 'last'
}) {
  const fmt = (v: number) => (duration ? formatDuration(v) : formatNumber(v))
  const color = METRIC_COLOR[family]
  const inner = useInnerMotion()
  const values = daily.map((d) => d.value ?? 0)
  const total = values.reduce((a, b) => a + b, 0)
  const peak = Math.max(...values, target / 7, 1) * 1.1
  const pace = target / 7
  const todayValue = daily.find((d) => d.date === todayKey)?.value ?? null
  const when = period === 'last' ? 'last week' : 'this week'
  const summary = `${period === 'last' ? 'Last week' : 'This week'}: ${fmt(total)} of ${fmt(target)}${duration ? '' : ` ${unit}`}. ${daily
    .map((d) => `${formatDay(d.date)} ${d.value === null ? 'no data' : fmt(d.value)}`)
    .join(', ')}.`

  const [rowRef, width] = useMeasuredWidth(320)
  const heights = daily.map((d) => (d.value === null ? 0 : Math.max(3, (d.value / peak) * 100)))
  const [tipRef, tip] = useChartTip(
    daily.map((d, i) => {
      const future = d.date > todayKey
      const { x, w } = columnAnchorX(i, daily.length, width, GAP)
      const top = PLOT_TOP + PLOT_H * (1 - (d.value === null ? 3 / PLOT_H : heights[i] / 100))
      return {
        anchor: barAnchor(x, top, PLOT_TOP + PLOT_H, w),
        content: {
          title: `${formatDay(d.date)}${d.date === todayKey ? ' (today)' : ''}`,
          rows: [{ value: d.value === null ? (future ? 'Upcoming' : 'No data') : `${fmt(d.value)}${duration ? '' : ` ${unit.replace(' / week', '')}`}` }],
        },
      }
    }),
  )

  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div ref={tipRef} role="group" aria-label={summary} className="relative h-24 pt-5">
        <div ref={rowRef} className="relative flex h-full items-end gap-1.5 border-b border-rule">
          {daily.map((d, i) => {
            const h = heights[i]
            const on = tip.active === i
            const grow = growProps(inner, i, 'y')
            return (
              <div
                key={d.date}
                {...tip.bind(i)}
                className={`flex h-full min-w-0 flex-1 cursor-default items-end rounded-t-[3px] outline-offset-2 ${on ? 'bg-surface-2' : ''}`}
              >
                <div
                  className={`w-full rounded-t-[3px] ${grow.className ?? ''}`}
                  style={{
                    ...(d.value === null
                      ? { height: 3, background: 'var(--track)' }
                      : d.date === todayKey
                        ? { height: `${h}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                        : { height: `${h}%`, background: color.fill }),
                    ...grow.style,
                  }}
                />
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
        {tip.node}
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
        {duration ? '' : ` ${unit.replace(' / week', '')}`} {when}.
        Each day's bar is its share; the dashed line is an even pace
        {duration && ` of about ${formatDurationWords(weeklyToDaily(target))} a day`}.
        {period === 'this' && duration && todayValue !== null && ` Today so far: ${formatDurationWords(todayValue)}.`}
      </figcaption>
    </figure>
  )
}
