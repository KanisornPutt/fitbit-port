/* Recent history for one goal: one bar per day for the last 14 days with
   the target drawn as an annotated dashed line ("goal 8,000"). Met days use
   the metric's fill, short days a pale tint of it, today (still filling up)
   an outline. Colour is backed by the legend and the "met N of M" summary. */

import { formatDuration } from '../../lib/duration'
import { formatCompact, formatNumber } from '../../lib/format'
import { formatDay, formatShortDate } from '../../lib/dates'

export const WEEKDAY_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import type { HistoryStats } from './goalMeta'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { useMeasuredWidth } from '../vitals/chartMath'
import { columnAnchorX, PLOT_TOP, PLOT_H } from './barColumns'

const GAP = 3

export function GoalHistory({
  stats,
  target,
  family,
  unit,
  digits,
  zeroBased,
  duration = false,
  summaryLabel,
  weekdays = false,
  todayKey,
}: {
  stats: HistoryStats
  target: number
  family: MetricKey
  unit: string
  digits: number
  /** Daily totals start at 0; nightly vitals zoom to their range. */
  zeroBased: boolean
  /** Values are minutes: show "7h 30m". */
  duration?: boolean
  /** Names a finished week ("The week of Dec 7"): the summary then has no streak. */
  summaryLabel?: string
  /** RD-02: a Monday-to-Sunday week: one weekday letter under each bar, today in bold. */
  weekdays?: boolean
  todayKey?: string
}) {
  const color = METRIC_COLOR[family]
  const values = stats.days.map((d) => d.value).filter((v): v is number => v !== null)
  // The sleep goal also carries time in bed: a lighter bar behind the asleep bar.
  const inBeds = stats.days.map((d) => d.inBed ?? null).filter((v): v is number => v !== null)
  const hasInBed = inBeds.length > 0
  const hi = Math.max(target, ...values, ...inBeds) * 1.08
  const lo = zeroBased || values.length === 0 ? 0 : Math.max(0, Math.min(target, ...values) * 0.88)
  const pct = (v: number) => ((v - lo) / (hi - lo || 1)) * 100
  const targetPct = pct(target)
  const first = stats.days[0]
  const last = stats.days[stats.days.length - 1]
  const summary = summaryLabel
    ? `${summaryLabel}: goal met on ${stats.met} of ${stats.judged} days.`
    : `Last ${stats.days.length} days: goal met on ${stats.met} of ${stats.judged} days; current streak ${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}.`

  const [rowRef, width] = useMeasuredWidth(320)
  const heights = stats.days.map((d) => (d.value === null ? 0 : Math.max(3, pct(d.value))))
  const bedHeights = stats.days.map((d) => (d.inBed == null ? 0 : Math.max(3, pct(d.inBed))))
  const fmtValue = (v: number) => (duration ? formatDuration(v) : `${formatNumber(v, digits)} ${unit}`)
  const [tipRef, tip] = useChartTip(
    stats.days.map((d, i) => {
      const status = d.value === null ? null : d.today && d.met === null ? 'So far today' : d.met ? 'Goal met' : 'Short of goal'
      const { x, w } = columnAnchorX(i, stats.days.length, width, GAP)
      const tall = Math.max(heights[i], bedHeights[i])
      const top = PLOT_TOP + PLOT_H * (1 - (d.value === null ? 3 / PLOT_H : tall / 100))
      return {
        anchor: barAnchor(x, top, PLOT_TOP + PLOT_H, w),
        content: {
          title: `${formatDay(d.date)}${d.today ? ' (today)' : ''}`,
          rows: [
            { value: d.value === null ? 'No data' : hasInBed && d.inBed != null ? `${fmtValue(d.value)} asleep` : fmtValue(d.value) },
            ...(d.value !== null && hasInBed && d.inBed != null ? [{ value: `${formatDuration(d.inBed)} in bed` }] : []),
            ...(status ? [{ value: status }] : []),
          ],
        },
      }
    }),
  )

  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div ref={tipRef} role="group" aria-label={summary} className="relative h-24 pt-5">
        <div ref={rowRef} className="relative flex h-full items-end gap-[3px] border-b border-rule">
          {stats.days.map((d, i) => {
            const h = heights[i]
            const style: React.CSSProperties =
              d.value === null
                ? { height: 3, background: 'var(--track)' }
                : d.today && d.met === null
                  ? { height: `${h}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                  : { height: `${h}%`, background: d.met ? color.fill : `color-mix(in srgb, ${color.fill} 30%, var(--surface))` }
            const on = tip.active === i
            return (
              <div
                key={d.date}
                {...tip.bind(i)}
                className={`relative flex h-full min-w-0 flex-1 cursor-default items-end rounded-t-[3px] outline-offset-2 ${on ? 'bg-surface-2' : ''}`}
              >
                {hasInBed && d.inBed != null && (
                  <div
                    aria-hidden="true"
                    className="absolute bottom-0 rounded-t-[3px] border border-b-0 border-rule bg-track"
                    style={{ height: `${bedHeights[i]}%`, left: 0, right: 0 }}
                  />
                )}
                <div className="relative w-full rounded-t-[3px]" style={style} />
              </div>
            )
          })}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink-text"
            style={{ bottom: `${targetPct}%` }}
          >
            <span className="absolute right-0 bottom-0.5 rounded bg-surface px-1 text-xs font-semibold text-ink-text">
              goal {duration ? formatDuration(target) : formatCompact(target)}
            </span>
          </div>
        </div>
        {tip.node}
      </div>
      {weekdays ? (
        <div aria-hidden="true" className="flex gap-[3px] text-xs text-fg-muted">
          {stats.days.map((d, i) => (
            <span key={d.date} className={`min-w-0 flex-1 text-center ${d.date === todayKey ? 'font-bold text-fg' : ''}`}>
              {WEEKDAY_LETTER[i]}
            </span>
          ))}
        </div>
      ) : (
        <div aria-hidden="true" className="flex justify-between text-xs text-fg-muted">
          <span>{formatShortDate(first.date)}</span>
          <span>{last.today ? 'Today' : formatShortDate(last.date)}</span>
        </div>
      )}
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: color.fill }} />
          {hasInBed ? 'Asleep, met' : 'Met'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-[3px]"
            style={{ background: `color-mix(in srgb, ${color.fill} 30%, var(--surface))` }}
          />
          {hasInBed ? 'Asleep, short' : 'Short'}
        </span>
        {hasInBed && (
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px] border border-rule bg-track" />
            In bed
          </span>
        )}
        {last.today && last.met === null && last.value !== null && (
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ border: `2px dashed ${color.fill}` }} />
            Today so far
          </span>
        )}
      </figcaption>
    </figure>
  )
}
