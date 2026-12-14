/* Bedtime / wake-time chart (design option B): one mark per night on a clock axis, earlier
   times higher up, with the goal as a dashed line. Nights that hit the goal use the sleep
   colour, misses are grey (the legend and each night's tooltip say which is which). Bedtime
   runs on a noon-to-noon axis and shows when you settled as a filled dot, joined by a short
   line to a hollow dot for when you fell asleep. Nights with no data leave a gap. */

import { METRIC_COLOR } from '../../lib/chart'
import { formatDay, formatShortDate } from '../../lib/dates'
import { WEEKDAY_LETTER } from './GoalHistory'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { useMeasuredWidth } from '../vitals/chartMath'
import type { TimeNight } from './goalApi'
import { axisValue, formatHourOfDay, formatTimeOfDay, parseClock } from './goalMeta'

const H = 140
const L = 44
const R = 8
const T = 12
const B = 22
const MISS = 'var(--rule-strong)'

export function ClockChart({
  nights,
  target,
  metric,
  todayKey,
  label,
  weekdays = false,
}: {
  nights: TimeNight[]
  /** Goal time, minutes after midnight. */
  target: number
  metric: 'bedtime' | 'wake_time'
  todayKey: string
  /** Names the chart: "Last 14 nights" or "The week of Dec 7". */
  label: string
  /** RD-02: a Monday-to-Sunday week: one weekday letter under each night, today in bold. */
  weekdays?: boolean
}) {
  const color = METRIC_COLOR.sleep
  const bed = metric === 'bedtime'
  const [rowRef, width] = useMeasuredWidth(320)
  const W = width
  const n = Math.max(1, nights.length)
  const parsed = nights.map((night) => {
    const t = parseClock(night.time)
    const a = bed ? parseClock(night.asleep_time) : null
    return { night, t, a: a !== null && t !== null && a !== t ? a : null }
  })
  const val = (m: number) => axisValue(metric, m)
  const values = [val(target), ...parsed.flatMap((p) => [p.t, p.a].filter((v): v is number => v !== null).map(val))]
  const lo = Math.floor((Math.min(...values) - 30) / 60) * 60
  const hi = Math.max(lo + 120, Math.ceil((Math.max(...values) + 30) / 60) * 60)
  const y = (v: number) => T + ((v - lo) / (hi - lo)) * (H - T - B)
  const colW = (W - L - R) / n
  const x = (i: number) => L + (i + 0.5) * colW
  const step = Math.max(60, Math.ceil((hi - lo) / 60 / 4) * 60)
  const ticks: number[] = []
  for (let v = lo; v <= hi; v += step) ticks.push(v)
  // Axis value back to a time of day: bedtime's axis starts at noon.
  const clock = (v: number) => (bed ? v + 720 : v)

  const judged = parsed.filter((p) => p.night.status === 'hit' || p.night.status === 'miss')
  const hits = judged.filter((p) => p.night.status === 'hit').length
  const word = bed ? 'bedtime' : 'wake-up'
  const summary = `${label}: ${word} goal by ${formatTimeOfDay(target)}, met on ${hits} of ${judged.length} nights.`

  const [tipRef, tip] = useChartTip(
    parsed.map((p, i) => {
      const { night } = p
      const top = p.t === null ? H - B : y(val(p.t))
      const rows: { value: string }[] = []
      if (p.t === null) rows.push({ value: night.status === 'to_come' ? 'Still to come' : 'No data' })
      else {
        rows.push({
          value: bed ? `Settled ${formatTimeOfDay(p.t)}${p.a !== null ? ` · asleep ${formatTimeOfDay(p.a)}` : ''}` : `Up ${formatTimeOfDay(p.t)}`,
        })
        rows.push({ value: night.status === 'hit' ? 'Goal met' : night.status === 'miss' ? 'Missed the goal' : 'So far' })
      }
      return {
        anchor: barAnchor(x(i), top, H - B, 10),
        content: { title: `${formatDay(night.date)}${night.date === todayKey ? ' (today)' : ''}`, rows },
      }
    }),
  )

  const first = nights[0]
  const last = nights[nights.length - 1]
  const goalY = y(val(target))

  return (
    <figure className="m-0 grid min-w-0 gap-2">
      <div ref={tipRef} role="group" aria-label={summary} className="relative min-w-0" style={{ height: H }}>
        <div ref={rowRef} className="absolute inset-0">
          <svg width={W} height={H} className="block overflow-visible" style={{ fontSize: 12 }}>
            {parsed.map((_, i) =>
              tip.active === i ? <rect key={`on-${i}`} x={L + i * colW} y={T - 4} width={colW} height={H - B - T + 4} rx={4} fill="var(--surface-2)" /> : null,
            )}
            {ticks.map((v) => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--border)" />
                <text x={L - 6} y={y(v) + 4} textAnchor="end" fill="var(--fg-muted)">
                  {formatHourOfDay(clock(v))}
                </text>
              </g>
            ))}
            <line x1={L} x2={W - R} y1={goalY} y2={goalY} stroke="var(--ink-text)" strokeWidth={2} strokeDasharray="5 4" />
            <text x={W - R} y={goalY - 5} textAnchor="end" fontWeight={600} fill="var(--ink-text)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
              goal {formatTimeOfDay(target)}
            </text>
            {parsed.map((p, i) => {
              if (p.t === null) return null
              const c = p.night.status === 'miss' ? MISS : color.fill
              const cx = x(i)
              return (
                <g key={p.night.date}>
                  {p.a !== null && (
                    <>
                      <line x1={cx} x2={cx} y1={y(val(p.t))} y2={y(val(p.a))} stroke={c} strokeWidth={2} />
                      <circle cx={cx} cy={y(val(p.a))} r={3.5} fill="var(--surface)" stroke={c} strokeWidth={1.5} />
                    </>
                  )}
                  <circle cx={cx} cy={y(val(p.t))} r={5} fill={c} />
                </g>
              )
            })}
            {weekdays ? (
              parsed.map((p, i) => (
                <text key={`wd-${p.night.date}`} x={x(i)} y={H - 6} textAnchor="middle" fill={p.night.date === todayKey ? 'var(--fg)' : 'var(--fg-muted)'} fontWeight={p.night.date === todayKey ? 700 : 400}>
                  {WEEKDAY_LETTER[i]}
                </text>
              ))
            ) : (
              <>
                <text x={L} y={H - 6} fill="var(--fg-muted)">
                  {formatShortDate(first.date)}
                </text>
                <text x={W - R} y={H - 6} textAnchor="end" fill="var(--fg-muted)">
                  {last.date === todayKey ? 'Today' : formatShortDate(last.date)}
                </text>
              </>
            )}
            {parsed.map((p, i) => (
              <rect
                key={`hit-${p.night.date}`}
                {...tip.bind(i)}
                x={L + i * colW}
                y={0}
                width={colW}
                height={H - B}
                fill="transparent"
                className="cursor-default outline-offset-[-2px]"
              />
            ))}
          </svg>
        </div>
        {tip.node}
      </div>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block size-3 rounded-full" style={{ background: color.fill }} />
          {bed ? 'Settled, goal met' : 'Up on time'}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block size-3 rounded-full" style={{ background: MISS }} />
          {bed ? 'Settled, missed' : 'Up late'}
        </span>
        {bed && (
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden="true" className="inline-block size-3 rounded-full" style={{ border: `1.5px solid ${color.fill}` }} />
            Fell asleep (for reference)
          </span>
        )}
      </figcaption>
    </figure>
  )
}
