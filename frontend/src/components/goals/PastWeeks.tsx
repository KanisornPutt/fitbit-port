/* 0.12.2 RPW-02: past weeks of a weekly goal (active zone minutes). One bar per week (the
   last 8 completed Monday-to-Sunday weeks, then this week dashed as in progress) against
   the weekly target, labelled at the right end of its line like the other charts. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatShortDate } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { formatNumber, plural } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { useMeasuredWidth } from '../vitals/chartMath'
import { PLOT_H, PLOT_TOP, columnAnchorX } from './barColumns'
import type { PastWeek } from './goalApi'

const GAP = 6

/** How many of the newest weeks met the target in a row (0 when the last one didn't). */
export function metRun(weeks: PastWeek[]): number {
  let run = 0
  for (let i = weeks.length - 1; i >= 0 && weeks[i].met; i--) run++
  return run
}

export function PastWeeks({
  weeks,
  thisWeek,
  target,
  unit,
  family,
  duration = false,
}: {
  weeks: PastWeek[]
  /** This week so far: Monday's date and the total to date. */
  thisWeek: { start: string; total: number | null }
  target: number
  unit: string
  family: MetricKey
  duration?: boolean
}) {
  const fmt = (v: number) => (duration ? formatDuration(v) : formatNumber(v))
  const u = duration ? '' : ` ${unit.replace(' / week', '')}`
  const color = METRIC_COLOR[family]
  const inner = useInnerMotion()
  const bars = [...weeks.map((w) => ({ ...w, current: false })), { start: thisWeek.start, end: '', total: thisWeek.total, days_with_data: 0, met: null, current: true }]
  const peak = Math.max(...bars.map((b) => b.total ?? 0), target, 1) * 1.15
  const heights = bars.map((b) => (b.total === null ? 0 : Math.max(3, (b.total / peak) * 100)))
  const judged = weeks.filter((w) => w.met !== null)
  const met = judged.filter((w) => w.met).length
  const run = metRun(weeks)

  const [rowRef, width] = useMeasuredWidth(320)
  const [tipRef, tip] = useChartTip(
    bars.map((b, i) => {
      const { x, w } = columnAnchorX(i, bars.length, width, GAP)
      const top = PLOT_TOP + PLOT_H * (1 - (b.total === null ? 3 / PLOT_H : heights[i] / 100))
      return {
        anchor: barAnchor(x, top, PLOT_TOP + PLOT_H, w),
        content: {
          title: b.current ? `This week (from ${formatShortDate(b.start)})` : `${formatShortDate(b.start)} – ${formatShortDate(b.end)}`,
          rows: [
            {
              value:
                b.total === null
                  ? 'No data'
                  : `${fmt(b.total)}${u}${b.current ? ' so far' : b.met ? ' · met' : ' · not met'}`,
            },
          ],
        },
      }
    }),
  )
  const summary = `Past weeks against the ${fmt(target)}${u} weekly target: ${bars
    .map((b) => `${b.current ? 'this week so far' : `week of ${formatShortDate(b.start)}`} ${b.total === null ? 'no data' : `${fmt(b.total)}${b.met ? ', met' : ''}`}`)
    .join('; ')}.`

  return (
    <figure className="m-0 mt-5 grid min-w-0 gap-2" data-testid="past-weeks">
      <h3 className="m-0 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Past weeks</h3>
      <div className="flex min-w-0 gap-2">
        <div className="min-w-0 flex-1">
          <div ref={tipRef} role="group" aria-label={summary} className="relative h-24 pt-5">
            <div ref={rowRef} className="relative flex h-full items-end gap-1.5 border-b border-rule">
              {bars.map((b, i) => {
                const grow = growProps(inner, i, 'y')
                return (
                  <div
                    key={b.start}
                    {...tip.bind(i)}
                    className={`relative flex h-full min-w-0 flex-1 cursor-default items-end rounded-t-[3px] outline-offset-2 ${tip.active === i ? 'bg-surface-2' : ''}`}
                  >
                    {b.met && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 text-center text-xs font-bold text-good-text"
                        style={{ bottom: `calc(${heights[i]}% + 2px)` }}
                      >
                        ✓
                      </span>
                    )}
                    <div
                      className={`w-full rounded-t-[3px] ${grow.className ?? ''}`}
                      style={{
                        ...(b.total === null
                          ? { height: 3, background: 'var(--track)' }
                          : b.current
                            ? { height: `${heights[i]}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                            : { height: `${heights[i]}%`, background: color.fill }),
                        ...grow.style,
                      }}
                    />
                  </div>
                )
              })}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink-text"
                style={{ bottom: `${(target / peak) * 100}%` }}
              />
            </div>
            {tip.node}
          </div>
          <div aria-hidden="true" className="mt-2 flex gap-1.5 text-xs text-fg-muted">
            {bars.map((b, i) => (
              <span key={b.start} className={`min-w-0 flex-1 text-center ${b.current ? 'font-bold text-fg' : ''}`}>
                {b.current ? 'now' : i % 2 === weeks.length % 2 ? formatShortDate(b.start).replace(/^(\w{3}) /, '$1 ') : ''}
              </span>
            ))}
          </div>
        </div>
        {/* Option A: the target named at the right end of its line. */}
        <div aria-hidden="true" className="relative h-24 w-14 shrink-0 pt-5">
          <div className="absolute left-0 leading-tight" style={{ bottom: `calc(${(target / peak) * 76}px - 0.85rem)` }}>
            <div className="text-xs font-semibold text-ink-text">target</div>
            <div className="text-[0.8125rem] font-bold text-ink-text tabular-nums">{fmt(target)}</div>
          </div>
        </div>
      </div>
      <figcaption className="m-0 text-sm text-fg-muted">
        {judged.length === 0 ? (
          'No synced weeks yet in the last 8.'
        ) : (
          <>
            Met in <b className="font-semibold text-fg">{met} of the last {plural(judged.length, 'week')}</b>
            {' · '}
            {run > 0 ? <b className="font-semibold text-good-text">{run}-week run</b> : 'no current run'}. Each week uses today's
            target.
          </>
        )}
      </figcaption>
    </figure>
  )
}
