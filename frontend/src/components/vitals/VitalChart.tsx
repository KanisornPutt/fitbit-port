/* One vital over the past 28 nights: the personal usual range shaded, the
   line in the metric's colour, and the nights counting towards a flag
   ringed and labelled in words ("▲ 4 nights above usual"), so the flag never
   relies on colour alone (the RHR line is itself red). */

import { formatShortDate } from '../../lib/dates'
import { niceTicks } from '../../lib/chart'
import { formatNumber } from '../../lib/format'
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
}: VitalChartProps) {
  const [ref, width] = useMeasuredWidth()
  const height = Math.round(clamp(width / 3, 140, 280))
  const iw = Math.max(1, width - PAD.l - PAD.r)
  const ih = height - PAD.t - PAD.b

  const values = points.map((p) => p.value)
  if (band) values.push(band.low, band.high)
  const ticks = niceTicks(Math.min(...values), Math.max(...values))
  const y0 = ticks[0]
  const y1 = ticks[ticks.length - 1]
  const span = Math.max(1, daysBetween(start, end))
  const x = (date: string) => PAD.l + (iw * daysBetween(start, date)) / span
  const y = (v: number) => PAD.t + ih * (1 - (v - y0) / (y1 - y0 || 1))
  const xTicks = dateTicks(start, end, width < 420 ? 14 : 7)
  const fmt = (v: number) => formatNumber(v, digits)

  const outside = new Set(outsideDates)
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

  return (
    <div ref={ref} className="min-w-0 overflow-hidden">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="block"
        data-chart="vital"
      >
        {band && (
          <rect
            x={PAD.l}
            y={y(band.high)}
            width={iw}
            height={Math.max(0, y(band.low) - y(band.high))}
            fill={bandColor}
            data-band=""
          />
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={PAD.l + iw} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <SvgText x={PAD.l - 8} y={y(t) + 4} anchor="end">
              {fmt(t)}
            </SvgText>
          </g>
        ))}
        <SvgText x={PAD.l - 8} y={12} anchor="end">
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
        <path d={gapPath(points, x, y)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        {points.map((p) => {
          const isOut = outside.has(p.date)
          return (
            <g key={p.date}>
              {isOut && <circle cx={x(p.date)} cy={y(p.value)} r={7} fill="none" stroke={markColor} strokeWidth={2} />}
              <circle
                cx={x(p.date)}
                cy={y(p.value)}
                r={isOut ? 3.5 : 2.8}
                fill={isOut ? markColor : 'var(--surface)'}
                stroke={isOut ? markColor : color}
                strokeWidth={1.5}
              >
                <title>{`${formatShortDate(p.date)}: ${fmt(p.value)} ${unit}${isOut ? ` (${direction} usual range)` : ''}`}</title>
              </circle>
            </g>
          )
        })}
        {callout && (
          <SvgText x={callout.x} y={callout.y} anchor={callout.anchor} color={markColor} weight={700} size={13} halo>
            {callout.text}
          </SvgText>
        )}
      </svg>
    </div>
  )
}
