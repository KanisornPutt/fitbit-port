/* Pure helpers for the sleep-stage timeline (hypnogram): clock maths, labels
   and the row order. Times are wall-clock where they were recorded (the ISO
   string's own offset), like the rest of the app. */

import type { SleepSegment } from '../../lib/api'
import { formatClock } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { minutesFrom } from '../today/sleepAxis'

/** Rows top to bottom, as in the stepped hypnogram. */
export const TIMELINE_ROWS = [
  { key: 'AWAKE', label: 'Awake', color: 'var(--st-awake)' },
  { key: 'REM', label: 'REM', color: 'var(--st-rem)' },
  { key: 'LIGHT', label: 'Light', color: 'var(--st-light)' },
  { key: 'DEEP', label: 'Deep', color: 'var(--st-deep)' },
] as const

export function rowIndex(stage: string): number {
  const i = TIMELINE_ROWS.findIndex((r) => r.key === stage)
  return i < 0 ? 2 : i
}

export function stageLabel(stage: string): string {
  return TIMELINE_ROWS.find((r) => r.key === stage)?.label ?? stage
}

export type PlacedSegment = SleepSegment & { a: number; b: number }

/** Segments with start/end as minutes from midnight of `dayKey`. */
export function placeSegments(segments: SleepSegment[], dayKey: string): PlacedSegment[] {
  return segments.map((s) => ({ ...s, a: minutesFrom(dayKey, s.start), b: minutesFrom(dayKey, s.end) }))
}

/** "2 AM", "12 PM" for a minute-of-day (rounded to the hour). */
export function hourLabel(minutes: number): string {
  const h = ((Math.round(minutes / 60) % 24) + 24) % 24
  return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`
}

/** Smallest gap between hour labels, in px, so "12 AM" labels never touch. */
const MIN_LABEL_GAP_PX = 48

/** Whole-hour tick positions inside [x0, x1]: every hour, or every 2 hours
 *  for a long span. Given the plot width in px, the step widens (2h, 3h, 4h,
 *  6h) until labels are at least MIN_LABEL_GAP_PX apart, so narrow cards
 *  (the selected-night column) don't overlap. */
export function hourTicks(x0: number, x1: number, plotWidthPx?: number): number[] {
  let step = x1 - x0 > 9 * 60 ? 120 : 60
  if (plotWidthPx && x1 > x0) {
    const pxPerMin = plotWidthPx / (x1 - x0)
    for (const s of [60, 120, 180, 240, 360]) {
      step = Math.max(step, s)
      if (s * pxPerMin >= MIN_LABEL_GAP_PX) break
    }
  }
  const out: number[] = []
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) out.push(t)
  return out
}

function clockOf(minutes: number): { text: string; suffix: string } {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(total / 60)
  return { text: `${h % 12 || 12}:${String(total % 60).padStart(2, '0')}`, suffix: h < 12 ? 'AM' : 'PM' }
}

/** "5:41–6:00 AM", or "11:50 PM–12:10 AM" when it crosses noon/midnight. */
export function rangeLabel(a: number, b: number): string {
  const from = clockOf(a)
  const to = clockOf(b)
  return from.suffix === to.suffix ? `${from.text}–${to.text} ${to.suffix}` : `${from.text} ${from.suffix}–${to.text} ${to.suffix}`
}

/** "Deep · 5:41–6:00 AM (19 min)" */
export function segmentLabel(s: PlacedSegment): string {
  return `${stageLabel(s.stage)} · ${rangeLabel(s.a, s.b)} (${Math.round(s.b - s.a)} min)`
}

/** Plain-language text for screen readers. */
export function timelineSummary(segments: SleepSegment[]): string {
  if (!segments.length) return 'No stage data for this night.'
  const totals: Record<string, number> = {}
  for (const s of segments) {
    const t = minutesFrom(s.start.slice(0, 10), s.end) - minutesFrom(s.start.slice(0, 10), s.start)
    totals[s.stage] = (totals[s.stage] ?? 0) + t
  }
  const parts = [...TIMELINE_ROWS].reverse().filter((r) => totals[r.key]).map((r) => `${r.label} ${formatDuration(totals[r.key])}`)
  return `Sleep stages from ${formatClock(segments[0].start)} to ${formatClock(segments[segments.length - 1].end)}: ${parts.join(', ')}.`
}
