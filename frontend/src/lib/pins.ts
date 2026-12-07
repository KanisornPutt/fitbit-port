/* Building the pinned items for "Ask about this" (R4-13): compact, only the numbers the card
   shows, with null / missing values left out (never sent as 0). A pin is a label, the metric,
   the dates it covers and a few values; the server allows 2 KB for all pins together. */

import type { MetricSummary } from './api'
import type { PinnedItem } from './chatApi'
import { formatNumber } from './format'

type Val = string | number | null | undefined

/** `label` is what the chip shows ("Recovery · 66"); empty values are dropped. */
export function makePin(label: string, values: Record<string, Val>, opts: { metric?: string; range?: string } = {}): PinnedItem {
  const kept: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === undefined || v === '' || v === '—') continue
    if (typeof v === 'number' && !Number.isFinite(v)) continue
    kept[k] = v
  }
  return { label: label.slice(0, 80), metric: opts.metric, range: opts.range, values: kept }
}

/** A vital's visible figures: latest, 7- and 28-day averages and the usual range. */
export function vitalValues(
  s: MetricSummary | undefined,
  unit: string,
  usual: { low: number; high: number } | null | undefined,
  digits = 0,
): Record<string, Val> {
  const f = (v: number | null | undefined) => (v == null ? null : `${formatNumber(v, digits)} ${unit}`)
  return {
    latest: f(s?.latest),
    avg_7d: f(s?.avg_7d),
    avg_28d: f(s?.avg_28d),
    usual_range: usual ? `${formatNumber(usual.low, digits)}–${formatNumber(usual.high, digits)} ${unit}` : null,
  }
}

/** "2026-11-30 to 2026-12-06" from the first and last date of a series. */
export function rangeOf(dates: string[]): string | undefined {
  if (!dates.length) return undefined
  const sorted = [...dates].sort()
  return `${sorted[0]} to ${sorted[sorted.length - 1]}`
}
