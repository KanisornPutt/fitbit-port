/* Recent history for one goal: one bar per day for the last 14 days with
   the target drawn as an annotated dashed line ("goal 8,000"). Met days use
   the metric's fill, short days a pale tint of it, today (still filling up)
   an outline. Colour is backed by the legend and the "met N of M" summary. */

import { formatDuration } from '../../lib/duration'
import { formatCompact, formatNumber } from '../../lib/format'
import { formatDay, formatShortDate } from '../../lib/dates'
import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import type { HistoryStats } from './goalMeta'

export function GoalHistory({
  stats,
  target,
  family,
  unit,
  digits,
  zeroBased,
  duration = false,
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
}) {
  const color = METRIC_COLOR[family]
  const values = stats.days.map((d) => d.value).filter((v): v is number => v !== null)
  const hi = Math.max(target, ...values) * 1.08
  const lo = zeroBased || values.length === 0 ? 0 : Math.max(0, Math.min(target, ...values) * 0.88)
  const pct = (v: number) => ((v - lo) / (hi - lo || 1)) * 100
  const targetPct = pct(target)
  const first = stats.days[0]
  const last = stats.days[stats.days.length - 1]
  const summary = `Last ${stats.days.length} days: goal met on ${stats.met} of ${stats.judged} days; current streak ${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}.`

  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div role="img" aria-label={summary} className="relative h-24 pt-5">
        <div className="relative flex h-full items-end gap-[3px] border-b border-rule">
          {stats.days.map((d) => {
            const h = d.value === null ? 0 : Math.max(3, pct(d.value))
            const style: React.CSSProperties =
              d.value === null
                ? { height: 3, background: 'var(--track)' }
                : d.today && d.met === null
                  ? { height: `${h}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                  : { height: `${h}%`, background: d.met ? color.fill : `color-mix(in srgb, ${color.fill} 30%, var(--surface))` }
            return (
              <div
                key={d.date}
                className="min-w-0 flex-1 rounded-t-[3px]"
                style={style}
                title={`${formatDay(d.date)}: ${d.value === null ? 'no data' : duration ? formatDuration(d.value) : `${formatNumber(d.value, digits)} ${unit}`}${d.today ? ' (today)' : ''}`}
              />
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
      </div>
      <div aria-hidden="true" className="flex justify-between text-xs text-fg-muted">
        <span>{formatShortDate(first.date)}</span>
        <span>{last.today ? 'Today' : formatShortDate(last.date)}</span>
      </div>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: color.fill }} />
          Met
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-[3px]"
            style={{ background: `color-mix(in srgb, ${color.fill} 30%, var(--surface))` }}
          />
          Short
        </span>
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
