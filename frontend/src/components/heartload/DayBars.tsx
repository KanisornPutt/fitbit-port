/* A week's days as bars, Mon–Sun, with a hover / tap tooltip per day (the chart-tooltip convention).
   A day with no minute data is a thin track mark ("No data"); days still to come are faint. */

import type { HeartLoadWeek } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { columnAnchorX, PLOT_H, PLOT_TOP } from '../goals/barColumns'
import { useMeasuredWidth } from '../vitals/chartMath'

const WEEKDAY = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const GAP = 6

export function DayBars({ week, todayKey }: { week: HeartLoadWeek; todayKey: string }) {
  const inner = useInnerMotion()
  const [rowRef, width] = useMeasuredWidth(320)
  const peak = Math.max(60, ...week.days.map((d) => d.load ?? 0)) * 1.1
  const heights = week.days.map((d) => (d.load === null ? 0 : Math.max(3, (d.load / peak) * 100)))
  const total = formatNumber(Math.round(week.total))
  const [tipRef, tip] = useChartTip(
    week.days.map((d, i) => {
      const { x, w } = columnAnchorX(i, week.days.length, width, GAP)
      const top = PLOT_TOP + PLOT_H * (1 - (d.load === null ? 3 / PLOT_H : heights[i] / 100))
      const future = d.date > todayKey
      return {
        anchor: barAnchor(x, top, PLOT_TOP + PLOT_H, w),
        content: {
          title: `${formatDay(d.date)}${d.date === todayKey ? ' (today)' : ''}`,
          rows: [{ value: d.load === null ? (future ? 'Upcoming' : 'No data') : `Heart load ${formatNumber(Math.round(d.load))}` }],
        },
      }
    }),
  )
  const summary = `Heart load per day, total ${total}. ${week.days.map((d) => `${formatDay(d.date)} ${d.load === null ? 'no data' : formatNumber(Math.round(d.load))}`).join(', ')}.`
  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div ref={tipRef} role="group" aria-label={summary} className="relative h-24 pt-5">
        <div ref={rowRef} className="relative flex h-full items-end gap-1.5 border-b border-rule">
          {week.days.map((d, i) => {
            const grow = growProps(inner, i, 'y')
            const future = d.date > todayKey
            return (
              <div
                key={d.date}
                {...tip.bind(i)}
                data-testid="hl-day"
                className={`flex h-full min-w-0 flex-1 cursor-default items-end rounded-t-[3px] outline-offset-2 ${tip.active === i ? 'bg-surface-2' : ''}`}
              >
                <div
                  className={`w-full rounded-t-[3px] ${grow.className ?? ''}`}
                  style={{
                    ...(d.load === null
                      ? { height: 3, background: 'var(--track)', opacity: future ? 0.5 : 1 }
                      : d.date === todayKey
                        ? { height: `${heights[i]}%`, border: '2px dashed var(--c-load)', background: 'transparent' }
                        : { height: `${heights[i]}%`, background: 'var(--c-load)' }),
                    ...grow.style,
                  }}
                />
              </div>
            )
          })}
        </div>
        {tip.node}
      </div>
      <div aria-hidden="true" className="flex gap-1.5 text-xs text-fg-muted">
        {week.days.map((d, i) => (
          <span key={d.date} className={`min-w-0 flex-1 text-center ${d.date === todayKey ? 'font-bold text-fg' : ''}`}>
            {WEEKDAY[i]}
          </span>
        ))}
      </div>
    </figure>
  )
}
