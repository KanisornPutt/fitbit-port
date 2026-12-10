/* Chart helpers shared by components/Chart.tsx (TrendChart) and any bespoke
   Recharts chart, so every chart follows the same conventions. */

import { formatDay, formatShortDate, formatWeekday } from './dates'
import { formatNumber } from './format'
import { FILL_MS, useRechartsMotion } from './motion'

export type MetricKey = 'sleep' | 'steps' | 'heart' | 'hrv' | 'mood' | 'main'

/** fill = bars/areas/swatches; text = lines, labels and points (>=4.5:1 on surfaces). */
export const METRIC_COLOR: Record<MetricKey, { fill: string; text: string; band: string }> = {
  sleep: { fill: 'var(--c-sleep)', text: 'var(--c-sleep-text)', band: 'var(--band-sleep)' },
  steps: { fill: 'var(--c-steps)', text: 'var(--c-steps-text)', band: 'var(--band-steps)' },
  heart: { fill: 'var(--c-heart)', text: 'var(--c-heart-text)', band: 'var(--band-heart)' },
  hrv: { fill: 'var(--c-hrv)', text: 'var(--c-hrv-text)', band: 'var(--band-hrv)' },
  mood: { fill: 'var(--c-mood)', text: 'var(--c-mood-text)', band: 'var(--mood-tint)' },
  main: { fill: 'var(--main)', text: 'var(--main-text)', band: 'var(--band)' },
}

export const AXIS_TICK = { fontSize: 12, fill: 'var(--fg-muted)' } as const
export const GRID = { stroke: 'var(--border)', vertical: false } as const
export const ANIMATION_MS = FILL_MS

/** The tooltip surface, shared by Recharts' tooltip and the hand-drawn charts' ChartTooltip. */
export const TOOLTIP_STYLE = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  color: 'var(--fg)',
  fontSize: 14,
} as const

export function tooltipProps(formatValue: (v: number) => string = (v) => formatNumber(v)) {
  return {
    cursor: { stroke: 'var(--rule)', fill: 'var(--surface-2)' },
    contentStyle: TOOLTIP_STYLE,
    itemStyle: { color: 'var(--fg)' },
    labelStyle: { color: 'var(--fg-muted)', fontWeight: 600 },
    labelFormatter: (label: unknown) => (typeof label === 'string' && /^\d{4}-\d{2}-\d{2}/.test(label) ? formatDay(label) : String(label)),
    formatter: (value: unknown, name: unknown) => [
      typeof value === 'number' ? formatValue(value) : '—',
      String(name),
    ],
  }
}

/** Recharts animation props (Release 0.10): draw in once, within a card's first-view
    entrance; render finished on revisits, refetches and under reduced motion. */
export function useChartAnimation(): { isAnimationActive: boolean; animationDuration: number; animationBegin: number } {
  return useRechartsMotion()
}

/** Even, round y-axis ticks covering [min, max]: niceTicks(54, 62) -> [50, 55, 60, 65]. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return []
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1
    min -= pad
    max += pad
  }
  const rawStep = (max - min) / Math.max(1, count - 1)
  const mag = 10 ** Math.floor(Math.log10(rawStep))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rawStep) ?? 10 * mag
  const start = Math.floor(min / step) * step
  const end = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step / 1e6; v += step) ticks.push(Number(v.toFixed(10)))
  return ticks
}

export type XFormat = 'weekday' | 'date' | ((dateKey: string) => string)

/** Weekday names for a single week ("Sun"), short dates beyond that ("Nov 29"). */
export function xTickFormatterFor(pointCount: number, format?: XFormat): (dateKey: string) => string {
  if (typeof format === 'function') return format
  const resolved = format ?? (pointCount <= 8 ? 'weekday' : 'date')
  return resolved === 'weekday' ? formatWeekday : formatShortDate
}

