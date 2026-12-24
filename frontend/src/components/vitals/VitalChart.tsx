/* One vital over the past 28 nights: the personal usual range shaded, the
   line in the metric's colour, and the nights counting towards a flag
   ringed and labelled in words ("▲ 4 nights above usual"), so the flag never
   relies on colour alone (the RHR line is itself red). */

import { formatDay, formatShortDate } from '../../lib/dates'
import { niceTicks } from '../../lib/chart'
import { formatNumber } from '../../lib/format'
import { FILL_MS, drawProps, fadeInProps, useInnerMotion } from '../../lib/motion'
import { type TipAnchor, type TipContent, useChartTip } from '../ChartTooltip'
import { SvgText } from './SvgText'
import { type DatedValue, clamp, dateTicks, daysBetween, gapPath, useMeasuredWidth } from './chartMath'

export type VitalChartProps = {
  points: DatedValue[]
  /** First and last day of the window (x domain). */
  start: string
  end: string
  unit: string
  digits: number
  /** Line + point colour (a `*-text` token). */
  color: string
  /** Usual-range band fill. */
  bandColor: string
  band: { low: number; high: number } | null
  /** Most recent nights outside the usual range in the worse direction. */
  outsideDates: string[]
  /** true = the streak is long enough to be a flag (attention); false = noted only. */
  flagged: boolean
  direction: 'above' | 'below'
  ariaLabel: string
  /** HRV only: 7-day average line and a normal range per day. Replaces `band`, and the
      nightly points are drawn as dots only (the average line carries the trend). */
  trend?: { avg: DatedValue[]; range: { date: string; low: number; high: number }[] } | null
  /** 0.12.2 REW-05: nights the early-warning signal was on; a light column behind each. */
  signalDates?: string[]
  /** HRV only: the recent nights behind the verdict, drawn as filled dots. */
  recentDates?: string[]
}

/** Closed polygon: the top edge of the range left to right, then the bottom edge back. */
function rangePath(
  r: { date: string; low: number; high: number }[],
  x: (d: string) => number,
  y: (v: number) => number,
): string {
  const top = r.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.date).toFixed(1)} ${y(p.high).toFixed(1)}`)
  const bottom = [...r].reverse().map((p) => `L${x(p.date).toFixed(1)} ${y(p.low).toFixed(1)}`)
  return `${top.join('')}${bottom.join('')}Z`
}

const PAD = { l: 44, r: 14, t: 26, b: 26 }

export function VitalChart({
  points,
  start,
  end,
  unit,
  digits,
  color,
  bandColor,
  band,
  outsideDates,
  flagged,
  direction,
  ariaLabel,
  trend = null,
  signalDates = [],
  recentDates = [],
}: VitalChartProps) {
  const [ref, width] = useMeasuredWidth()
  const inner = useInnerMotion()
  const height = Math.round(clamp(width / 3, 140, 280))
  const iw = Math.max(1, width - PAD.l - PAD.r)
  const ih = height - PAD.t - PAD.b

  const values = points.map((p) => p.value)
  if (band && !trend) values.push(band.low, band.high)
  if (trend) {
    for (const r of trend.range) values.push(r.low, r.high)
    for (const a of trend.avg) values.push(a.value)
  }
  const ticks = niceTicks(Math.min(...values), Math.max(...values))
  const y0 = ticks[0]
  const y1 = ticks[ticks.length - 1]
  const span = Math.max(1, daysBetween(start, end))
  const x = (date: string) => PAD.l + (iw * daysBetween(start, date)) / span
  const y = (v: number) => PAD.t + ih * (1 - (v - y0) / (y1 - y0 || 1))
  const xTicks = dateTicks(start, end, width < 420 ? 14 : 7)
  const fmt = (v: number) => formatNumber(v, digits)

  const outside = new Set(outsideDates)
  const recent = new Set(recentDates)
  const outsidePts = points.filter((p) => outside.has(p.date))
  const markColor = flagged ? 'var(--attention-text)' : 'var(--fg-muted)'
  let callout: { x: number; y: number; anchor: 'start' | 'end'; text: string } | null = null
  if (outsidePts.length) {
    const first = outsidePts[0]
    const last = outsidePts[outsidePts.length - 1]
    const n = outsidePts.length
    const word = direction === 'above' ? 'above' : 'below'
    const text = `${direction === 'above' ? '▲' : '▼'} ${n} ${n === 1 ? 'night' : 'nights'} ${word} usual${flagged ? '' : ' · watching'}`
    // Above the highest point of the run when it ran high, below the lowest when it ran low.
    const ys = outsidePts.map((p) => y(p.value))
    const yy = direction === 'above' ? Math.max(14, Math.min(...ys) - 12) : Math.min(height - PAD.b - 4, Math.max(...ys) + 22)
    const anchorEnd = x(last.date) > PAD.l + iw * 0.5
    callout = { x: anchorEnd ? x(last.date) : x(first.date), y: yy, anchor: anchorEnd ? 'end' : 'start', text }
  }

  const colW = iw / span
  const signals = new Set(signalDates)
  const signalCols = signalDates.filter((d) => d >= start && d <= end)
  const avgByDate = new Map((trend?.avg ?? []).map((a) => [a.date, a.value]))
  const rangeByDate = new Map((trend?.range ?? []).map((r) => [r.date, r]))
  const [tipRef, tip] = useChartTip(
    points.map((p): { anchor: TipAnchor; content: TipContent } => {
      const rows: TipContent['rows'] = [{ label: trend ? 'Night' : undefined, value: `${fmt(p.value)} ${unit}`.trim() }]
      const avg = avgByDate.get(p.date)
      if (avg !== undefined) rows.push({ label: '7-day average', value: `${fmt(avg)} ${unit}`.trim() })
      const rg = rangeByDate.get(p.date)
      if (rg) rows.push({ label: 'Normal range', value: `${fmt(rg.low)} to ${fmt(rg.high)} ${unit}`.trim() })
      if (outside.has(p.date)) rows.push({ value: `${direction === 'above' ? 'Above' : 'Below'} your usual range` })
      if (signals.has(p.date)) rows.push({ value: 'Early-warning signal on' })
      return {
        anchor: { x: x(p.date), top: y(p.value) - 8, bottom: y(p.value) + 8, halfW: 8, flipBelow: true },
        content: { title: formatDay(p.date), rows },
      }
    }),
  )
  const activePoint = tip.active !== null ? points[tip.active] : null

  return (
    <div ref={tipRef} className="relative">
    <div ref={ref} className="min-w-0 overflow-hidden">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={ariaLabel}
        className="block"
        data-chart="vital"
      >
        {signalCols.map((d) => (
          <rect
            key={`ew-${d}`}
            x={Math.max(PAD.l, x(d) - Math.max(colW, 6) / 2)}
            y={PAD.t}
            width={Math.max(colW, 6)}
            height={ih}
            fill="var(--attention-bg)"
            data-signal={d}
          />
        ))}
        {trend && trend.range.length > 1 && (
          <path
            d={rangePath(trend.range, x, y)}
            fill={bandColor}
            data-band="range-line"
            data-testid="hrv-range"
          />
        )}
        {band && !trend && (
          <rect
            x={PAD.l}
            y={y(band.high)}
            width={iw}
            height={Math.max(0, y(band.low) - y(band.high))}
            fill={bandColor}
            data-band=""
          />
        )}
        {activePoint && <line x1={x(activePoint.date)} x2={x(activePoint.date)} y1={PAD.t} y2={PAD.t + ih} stroke="var(--rule)" />}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={PAD.l + iw} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <SvgText x={PAD.l - 8} y={y(t) + 4} anchor="end">
              {fmt(t)}
            </SvgText>
          </g>
        ))}
        <SvgText x={2} y={12} anchor="start">
          {unit}
        </SvgText>
        <line x1={PAD.l} x2={PAD.l + iw} y1={PAD.t + ih} y2={PAD.t + ih} stroke="var(--rule)" />
        {xTicks.map((d) => {
          const xx = x(d)
          const anchor = xx > PAD.l + iw - 24 ? 'end' : xx < PAD.l + 24 ? 'start' : 'middle'
          return (
            <g key={d}>
              <line x1={xx} x2={xx} y1={PAD.t + ih} y2={PAD.t + ih + 4} stroke="var(--rule)" />
              <SvgText x={xx} y={height - 6} anchor={anchor}>
                {formatShortDate(d)}
              </SvgText>
            </g>
          )
        })}
        {trend ? (
          trend.avg.length > 0 && (
            <path d={gapPath(trend.avg, x, y)} fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" data-testid="hrv-avg-line" {...drawProps(inner)} />
          )
        ) : (
          <path d={gapPath(points, x, y)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" {...drawProps(inner)} />
        )}
        {points.map((p) => {
          const isOut = outside.has(p.date)
          const isRecent = recent.has(p.date)
          return (
            <g key={p.date} {...fadeInProps(inner, FILL_MS * 0.7)}>
              {isOut && <circle cx={x(p.date)} cy={y(p.value)} r={7} fill="none" stroke={markColor} strokeWidth={2} />}
              <circle
                cx={x(p.date)}
                cy={y(p.value)}
                r={isOut ? 3.5 : isRecent ? 4.5 : 2.8}
                fill={isOut ? markColor : isRecent ? color : 'var(--surface)'}
                data-recent={isRecent ? '' : undefined}
                stroke={isOut ? markColor : color}
                strokeWidth={1.5}
              />
            </g>
          )
        })}
        {callout && (
          <SvgText x={callout.x} y={callout.y} anchor={callout.anchor} color={markColor} weight={700} size={13} halo>
            {callout.text}
          </SvgText>
        )}
        {points.map((p, i) => (
          <rect key={p.date} x={x(p.date) - colW / 2} y={PAD.t} width={colW} height={ih} fill="transparent" className="outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ink-text" {...tip.bind(i)} />
        ))}
      </svg>
    </div>
    {tip.node}
    </div>
  )
}
