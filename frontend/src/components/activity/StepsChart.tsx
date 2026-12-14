/* Steps per day (week or month) in the steps colour, with a dashed goal line,
   a check above days that met it, and today hatched "so far". Bespoke SVG so
   today's in-progress bar and the checks read without any text. */

import { REF_GUTTER, REF_GUTTER_MIN_WIDTH, RefLabels } from '../RefLabels'
import { niceTicks } from '../../lib/chart'
import { formatDay, formatShortDate, formatWeekday } from '../../lib/dates'
import { formatCompact, formatNumber } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { chartHeightFor, useElementWidth } from '../sleep/useElementWidth'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { LegendItem } from '../ui'
import type { DayPoint } from './activityModel'

export function StepsChart({ points, goal, todayKey }: { points: DayPoint[]; goal: number | null; todayKey: string }) {
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const inner = useInnerMotion()
  const h = chartHeightFor(w)
  const small = w < 560
  const l = small ? 40 : 48
  // Option A (2026-12-14): the goal is named in a strip on the right, as on every chart.
  const gutter = goal !== null && w >= REF_GUTTER_MIN_WIDTH
  const r = gutter ? REF_GUTTER : 12
  const t = small ? 26 : 30
  const b = small ? 40 : 46
  const iw = Math.max(0, w - l - r)
  const ih = Math.max(0, h - t - b)
  const values = points.map((p) => p.value ?? 0)
  const ticks = niceTicks(0, Math.max(...values, goal ?? 0, 1000))
  const max = ticks[ticks.length - 1]
  const Y = (v: number) => t + ih * (1 - v / max)
  const band = iw / Math.max(1, points.length)
  const bw = Math.min(56, band * (points.length > 10 ? 0.7 : 0.58))
  const week = points.length <= 7
  const showValues = band >= 54
  const labelEvery = week ? 1 : Math.ceil(44 / band)

  const [tipRef, tip] = useChartTip(
    points.map((p, i) => {
      const cx = l + band * i + band / 2
      const top = p.value === null ? Y(0) - 20 : Y(p.value) - (showValues ? 22 : 0)
      return {
        anchor: barAnchor(cx, top, Y(0), bw),
        content: {
          title: formatDay(p.date),
          rows: [{ value: p.value === null ? 'No data' : `${formatNumber(p.value)} steps${p.date === todayKey ? ' so far' : ''}` }],
        },
      }
    }),
  )

  const summary = points
    .map((p) => `${formatDay(p.date)} ${p.value === null ? 'no data' : `${formatNumber(p.value)} steps`}${p.date === todayKey ? ' so far' : ''}`)
    .join('; ')

  return (
    <figure className="m-0 min-w-0">
      <div ref={tipRef} className="relative">
      <div ref={ref} className="w-full [contain:inline-size]">
        {w > 0 && (
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="group" className="block" aria-label={`Steps per day${goal ? ` against a ${formatNumber(goal)} goal` : ''}. ${summary}.`}>
            <defs>
              <pattern id="steps-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--band-steps)" />
                <rect width="2.5" height="6" fill="var(--c-steps)" />
              </pattern>
            </defs>
            {tip.active !== null && <rect x={l + band * tip.active} y={t} width={band} height={ih} fill="var(--surface-2)" />}
            {ticks.map((v) => (
              <g key={v}>
                <line x1={l} x2={w - r} y1={Y(v)} y2={Y(v)} stroke={v ? 'var(--border)' : 'var(--rule)'} />
                <text x={l - 8} y={Y(v) + 4} textAnchor="end" fontSize={12} fill="var(--fg-muted)">
                  {formatCompact(v)}
                </text>
              </g>
            ))}
            <text x={l - 8} y={t - 12} textAnchor="end" fontSize={12} fill="var(--fg-muted)">
              steps
            </text>
            {points.map((p, i) => {
              const cx = l + band * i + band / 2
              const isToday = p.date === todayKey
              const showLabel = i % labelEvery === (points.length - 1) % labelEvery
              return (
                <g key={p.date}>
                  {showLabel && (
                    <>
                      <text x={cx} y={h - b + 19} textAnchor="middle" fontSize={week ? 13 : 12} fill={isToday ? 'var(--ink-text)' : week ? 'var(--fg)' : 'var(--fg-muted)'} fontWeight={week || isToday ? 600 : 400}>
                        {week ? formatWeekday(p.date) : formatShortDate(p.date)}
                      </text>
                      {week && (
                        <text x={cx} y={h - b + 36} textAnchor="middle" fontSize={12} fill="var(--fg-muted)">
                          {isToday ? 'today' : small ? Number(p.date.slice(-2)) : formatShortDate(p.date)}
                        </text>
                      )}
                    </>
                  )}
                  {p.value === null ? (
                    <text x={cx} y={Y(0) - 6} textAnchor="middle" fontSize={13} fill="var(--fg-muted)">
                      —
                    </text>
                  ) : (
                    <>
                      <rect
                        {...growProps(inner, i, 'y')}
                        x={cx - bw / 2}
                        y={Y(p.value)}
                        width={bw}
                        height={Math.max(0, Y(0) - Y(p.value))}
                        rx={week ? 5 : 3}
                        fill={isToday ? 'url(#steps-hatch)' : 'var(--c-steps)'}
                        stroke={isToday ? 'var(--c-steps-text)' : undefined}
                        strokeWidth={isToday ? 1.5 : undefined}
                        strokeDasharray={isToday ? '4 3' : undefined}
                      />
                    </>
                  )}
                </g>
              )
            })}
            {goal !== null && (
              <>
                <line x1={l} x2={w - r} y1={Y(goal)} y2={Y(goal)} stroke="var(--ink-text)" strokeWidth={2} strokeDasharray="6 4" />
                {gutter && (
                  <RefLabels x={w - r} top={t} bottom={t + ih} labels={[{ y: Y(goal), name: 'goal', value: formatCompact(goal), kind: 'goal' }]} />
                )}
              </>
            )}
            {/* Bar values after the goal line, with a halo, so the line never runs through them. */}
            {points.map((p) => {
              if (p.value === null) return null
              const cx = l + band * points.indexOf(p) + band / 2
              const isToday = p.date === todayKey
              const met = goal !== null && p.value >= goal && !isToday
              return (
                <g key={p.date}>
                        {showValues ? (
                          <text x={cx} y={Y(p.value) - 8} textAnchor="middle" fontSize={13} fontWeight={700} stroke="var(--surface)" strokeWidth={4} strokeLinejoin="round" style={{ paintOrder: 'stroke' }} fill={met ? 'var(--good-text)' : isToday ? 'var(--ink-text)' : 'var(--fg)'}>
                            {met ? '✓ ' : ''}
                            {formatCompact(p.value)}
                          </text>
                        ) : (
                          met && (
                            <text x={cx} y={Y(p.value) - 6} textAnchor="middle" fontSize={12} fontWeight={700} stroke="var(--surface)" strokeWidth={4} strokeLinejoin="round" style={{ paintOrder: 'stroke' }} fill="var(--good-text)">
                              ✓
                            </text>
                          )
                        )}
                </g>
              )
            })}
            {points.map((p, i) => (
              <rect key={p.date} x={l + band * i} y={t} width={band} height={ih} fill="transparent" className="outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ink-text" {...tip.bind(i)} />
            ))}
          </svg>
        )}
      </div>
      {tip.node}
      </div>
      <figcaption className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-fg-muted">
        <LegendItem color="var(--c-steps)">Steps</LegendItem>
        <span className="inline-flex items-center gap-1.5">
          <i
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-[3px] border border-dashed border-steps-text"
            style={{ background: 'repeating-linear-gradient(135deg, var(--band-steps) 0 2px, var(--c-steps) 2px 4px)' }}
          />
          Today, so far
        </span>
        {goal !== null && (
          <>
            {!gutter && (
              <LegendItem color="var(--ink-text)" kind="dashed">
                {formatNumber(goal)} goal
              </LegendItem>
            )}
            <span className="inline-flex items-center gap-1 text-good-text">✓ goal met</span>
          </>
        )}
      </figcaption>
    </figure>
  )
}
