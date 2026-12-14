/* "Last weeks" for a habit goal: one bar per week (the last 8, then this week dashed) showing
   hits out of the nights (days) needed, with a ✓ on met weeks. Each bar is a button: a past
   week opens its nights below; "now" goes back to the This week tab. Streaks count weeks met. */

import { METRIC_COLOR, type MetricKey } from '../../lib/chart'
import { formatShortDate } from '../../lib/dates'
import { plural } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { useMeasuredWidth } from '../vitals/chartMath'
import { PLOT_H, PLOT_TOP, columnAnchorX } from './barColumns'
import type { HabitWeek } from './goalApi'
import { weeksMetRun } from './goalApi'

export function HabitWeeks({
  weeks,
  thisWeek,
  needed,
  noun,
  family,
  selected,
  onSelect,
  onThisWeek,
}: {
  weeks: HabitWeek[]
  /** This week so far. */
  thisWeek: { start: string; hits: number; met: boolean }
  needed: number
  /** "night" or "day". */
  noun: 'night' | 'day'
  family: MetricKey
  selected: number
  onSelect: (index: number) => void
  onThisWeek: () => void
}) {
  const color = METRIC_COLOR[family]
  const inner = useInnerMotion()
  const bars = [
    ...weeks.map((w) => ({ start: w.start, end: w.end, hits: w.hits, met: w.met, current: false })),
    { start: thisWeek.start, end: '', hits: thisWeek.hits, met: thisWeek.met as boolean | null, current: true },
  ]
  const heights = bars.map((b) => (b.met === null && !b.current ? 0 : Math.max(3, (b.hits / 7) * 100)))
  const judged = weeks.filter((w) => w.met !== null)
  const metCount = judged.filter((w) => w.met).length
  const run = weeksMetRun(weeks, thisWeek.met)
  const outOf = (b: { hits: number }) => `${b.hits} of ${needed} ${noun}s`

  const [rowRef, width] = useMeasuredWidth(320)
  const [tipRef, tip] = useChartTip(
    bars.map((b, i) => {
      const { x, w } = columnAnchorX(i, bars.length, width, 0)
      const top = PLOT_TOP + PLOT_H * (1 - (b.met === null && !b.current ? 3 / PLOT_H : heights[i] / 100))
      return {
        anchor: barAnchor(x, top, PLOT_TOP + PLOT_H, w),
        content: {
          title: b.current ? `This week (from ${formatShortDate(b.start)})` : `${formatShortDate(b.start)} – ${formatShortDate(b.end)}`,
          rows: [{ value: b.met === null && !b.current ? 'No data' : `${outOf(b)}${b.current ? ' so far' : b.met ? ' · met' : ' · not met'}` }],
        },
      }
    }),
  )
  const summary = `Past weeks, ${needed} ${noun}s needed each week: ${bars
    .map((b) => `${b.current ? 'this week so far' : `week of ${formatShortDate(b.start)}`} ${b.met === null && !b.current ? 'no data' : `${b.hits}${b.met ? ', met' : ''}`}`)
    .join('; ')}.`

  return (
    <figure className="m-0 mt-1 grid min-w-0 gap-2" data-testid="habit-weeks">
      <p className="m-0 text-sm text-fg-muted">Tap a week to see its {noun}s.</p>
      <div ref={tipRef} role="group" aria-label={summary} className="relative h-24 pt-5">
        <div ref={rowRef} className="relative flex h-full items-end border-b border-rule">
          {bars.map((b, i) => {
            const grow = growProps(inner, i, 'y')
            const on = !b.current && i === selected
            const empty = b.met === null && !b.current
            return (
              <button
                key={b.start}
                type="button"
                {...tip.bind(i)}
                role="button"
                aria-pressed={b.current ? undefined : on}
                aria-label={
                  b.current
                    ? `This week so far: ${outOf(b)}. Show this week.`
                    : `Week of ${formatShortDate(b.start)}: ${empty ? 'no data' : `${outOf(b)}${b.met ? ', met' : ', not met'}`}. Show its ${noun}s.`
                }
                onClick={() => (b.current ? onThisWeek() : onSelect(i))}
                className={`relative flex h-full min-w-0 flex-1 cursor-pointer items-end rounded-t-[6px] border-0 px-[3px] pt-0 pb-0 outline-offset-2 ${on ? 'bg-main-tint shadow-[inset_0_0_0_2px_var(--main-text)]' : tip.active === i ? 'bg-surface-2' : 'bg-transparent'}`}
              >
                {b.met && (
                  <span aria-hidden="true" className="absolute inset-x-0 text-center text-xs font-bold text-good-text" style={{ bottom: `calc(${heights[i]}% + 2px)` }}>
                    ✓
                  </span>
                )}
                <div
                  className={`w-full rounded-t-[3px] ${grow.className ?? ''}`}
                  style={{
                    ...(empty
                      ? { height: 3, background: 'var(--track)' }
                      : b.current
                        ? { height: `${heights[i]}%`, border: `2px dashed ${color.fill}`, background: 'transparent' }
                        : { height: `${heights[i]}%`, background: b.met ? color.fill : `color-mix(in srgb, ${color.fill} 30%, var(--surface))` }),
                    ...grow.style,
                  }}
                />
              </button>
            )
          })}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink-text"
            style={{ bottom: `${(needed / 7) * 100}%` }}
          >
            <span className="absolute right-0 bottom-0.5 rounded bg-surface px-1 text-xs font-semibold text-ink-text">need {needed}</span>
          </div>
        </div>
        {tip.node}
      </div>
      <div aria-hidden="true" className="flex text-xs text-fg-muted">
        {bars.map((b, i) => (
          <span key={b.start} className={`min-w-0 flex-1 text-center ${b.current || i === selected ? 'font-bold text-fg' : ''}`}>
            {b.current ? 'now' : i % 2 === weeks.length % 2 ? formatShortDate(b.start) : ''}
          </span>
        ))}
      </div>
      <figcaption className="m-0 text-sm text-fg-muted">
        {judged.length === 0 ? (
          'No synced weeks yet in the last 8.'
        ) : (
          <>
            Met in <b className="font-semibold text-fg">{metCount} of the last {plural(judged.length, 'week')}</b>
            {' · '}
            {run > 0 ? <b className="font-semibold text-good-text">{run}-week streak</b> : 'no current streak'}. Each week uses today's target.
          </>
        )}
      </figcaption>
    </figure>
  )
}
