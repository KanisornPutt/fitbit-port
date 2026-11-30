/* Small SVG-chart toolkit for the Vitals and Insights pages. These charts
   need things the shared <TrendChart> doesn't draw (words and icons written
   next to flagged nights, trend lines, threshold strips), so they're plain
   SVG built on the same conventions: lib/chart.ts ticks, 12px muted axis
   text, straight segments that break on missing days, and a bounded height
   (aspect between ~2:1 and 5:1). */

import { useLayoutEffect, useRef, useState } from 'react'
import { localDateKey, parseDateKey } from '../../lib/dates'

export type DatedValue = { date: string; value: number }

/** Width of a container, kept up to date with ResizeObserver. */
export function useMeasuredWidth(fallback = 560) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const w = el.clientWidth
      if (w > 0) setWidth(w)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Whole days from `a` to `b` (YYYY-MM-DD keys, local dates). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseDateKey(b).getTime() - parseDateKey(a).getTime()) / 86_400_000)
}

export function addDays(key: string, n: number): string {
  const d = parseDateKey(key)
  d.setDate(d.getDate() + n)
  return localDateKey(d)
}

/** Least-squares fit over the values in order (by index, like the backend's
    training_load._trend_direction), so the drawn trend agrees with its words. */
export function linearFit(values: number[]): { slope: number; at: (i: number) => number } | null {
  const n = values.length
  if (n < 2) return null
  const mx = (n - 1) / 2
  const my = values.reduce((a, b) => a + b, 0) / n
  let num = 0
  let den = 0
  values.forEach((v, i) => {
    num += (i - mx) * (v - my)
    den += (i - mx) ** 2
  })
  const slope = den === 0 ? 0 : num / den
  return { slope, at: (i) => my + slope * (i - mx) }
}

/** SVG path of straight segments that breaks wherever a day is missing. */
export function gapPath(points: DatedValue[], x: (date: string) => number, y: (v: number) => number): string {
  let d = ''
  let prev: DatedValue | null = null
  for (const p of points) {
    const gap = prev !== null && daysBetween(prev.date, p.date) > 1
    d += `${prev === null || gap ? 'M' : 'L'}${x(p.date).toFixed(1)} ${y(p.value).toFixed(1)}`
    prev = p
  }
  return d
}

/** Date ticks every `step` days, counted back from the last date so the most
    recent day is always labelled. */
export function dateTicks(start: string, end: string, step: number): string[] {
  const out: string[] = []
  const span = daysBetween(start, end)
  for (let back = 0; back <= span; back += step) out.unshift(addDays(end, -back))
  return out
}
