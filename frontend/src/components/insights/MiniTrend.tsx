/* A small 14-day chart with its least-squares trend drawn as a dashed line,
   used in pairs (load / recovery) so the training-load banner's words can be
   checked by eye. */

import { formatShortDate } from '../../lib/dates'
import { niceTicks } from '../../lib/chart'
import { formatNumber } from '../../lib/format'
import { SvgText } from '../vitals/SvgText'
import { type DatedValue, clamp, dateTicks, daysBetween, gapPath, linearFit, useMeasuredWidth } from '../vitals/chartMath'

const PAD = { l: 40, r: 12, t: 22, b: 24 }

export function MiniTrend({
  points,
  start,
  end,
  kind,
  color,
  unit,
  ariaLabel,
}: {
  points: DatedValue[]
  start: string
  end: string
  kind: 'bar' | 'line'
  color: string
  unit: string
  ariaLabel: string
}) {
  const [ref, width] = useMeasuredWidth(320)
  const height = Math.round(clamp(width / 3, 120, 200))
  const iw = Math.max(1, width - PAD.l - PAD.r)
  const ih = height - PAD.t - PAD.b
  const values = points.map((p) => p.value)
  const ticks = niceTicks(kind === 'bar' ? 0 : Math.min(...values), Math.max(...values), 3)
  const y0 = ticks[0] ?? 0
  const y1 = ticks[ticks.length - 1] ?? 1
  const span = Math.max(1, daysBetween(start, end))
  // Bars need half a slot of room at each end.
  const slot = iw / (span + 1)
  const x = (date: string) => PAD.l + slot / 2 + slot * daysBetween(start, date)
  const y = (v: number) => PAD.t + ih * (1 - (v - y0) / (y1 - y0 || 1))
  const fit = linearFit(values)
  const first = points[0]
  const last = points[points.length - 1]

  return (
    <div ref={ref} className="min-w-0 overflow-hidden">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="block" data-chart="mini-trend">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={PAD.l + iw} y1={y(t)} y2={y(t)} stroke="var(--border)" />
            <SvgText x={PAD.l - 8} y={y(t) + 4} anchor="end">
              {formatNumber(t)}
            </SvgText>
          </g>
        ))}
        <SvgText x={PAD.l - 8} y={12} anchor="end">
          {unit}
        </SvgText>
        <line x1={PAD.l} x2={PAD.l + iw} y1={PAD.t + ih} y2={PAD.t + ih} stroke="var(--rule)" />
        {dateTicks(start, end, 7).map((d) => (
          <SvgText key={d} x={x(d)} y={height - 6} anchor={x(d) > PAD.l + iw - 24 ? 'end' : x(d) < PAD.l + 24 ? 'start' : 'middle'}>
            {formatShortDate(d)}
          </SvgText>
        ))}
        {kind === 'bar'
          ? points.map((p) => {
              const bw = Math.max(3, Math.min(22, slot * 0.62))
              return (
                <rect key={p.date} x={x(p.date) - bw / 2} y={y(p.value)} width={bw} height={Math.max(0, y(y0) - y(p.value))} rx={2} fill={color}>
                  <title>{`${formatShortDate(p.date)}: ${formatNumber(p.value)} ${unit}`}</title>
                </rect>
              )
            })
          : (
            <>
              <path d={gapPath(points, x, y)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
              {points.map((p) => (
                <circle key={p.date} cx={x(p.date)} cy={y(p.value)} r={2.8} fill="var(--surface)" stroke={color} strokeWidth={1.5}>
                  <title>{`${formatShortDate(p.date)}: ${formatNumber(p.value)} ${unit}`}</title>
                </circle>
              ))}
            </>
          )}
        {fit && first && last && (
          <line
            x1={x(first.date)}
            y1={y(fit.at(0))}
            x2={x(last.date)}
            y2={y(fit.at(points.length - 1))}
            stroke="var(--fg)"
            strokeWidth={2}
            strokeDasharray="6 4"
            data-trend=""
          />
        )}
      </svg>
    </div>
  )
}
