/* Daytime heart rate (0.13): the pure maths behind the "Heart rate through the day" card.
   Everything here works in minutes from midnight of the picked day. Dips and the quietest
   stretch come from the server and are only converted, never recomputed. */

import type { HeartRateDay } from '../../lib/api'
import { rangeLabel } from '../sleep/timeline'

export type Minute = { t: number; a: number; mn: number; mx: number }
/** A drawn slot: `t` is its centre, `start` its first minute. */
export type Bucket = { t: number; start: number; a: number; mn: number; mx: number; n: number }
export type Span = [number, number]
export type Detail = 'auto' | '1' | '5'
export type Range = 'waking' | '24h'

/** Auto shows every minute while the visible span is at most this many minutes. */
export const AUTO_MINUTE_SPAN = 180
/** A zoom (drag, overview) never gets narrower than this many minutes. */
export const MIN_SPAN = 5
/** The overview tap centres this many minutes when the chart isn't zoomed. */
export const DEFAULT_ZOOM_SPAN = 120
/** Content width (inside the card's padding) under which the phone layout applies (Layers sheet,
    no resting label). 520 inside is about a 560 px card, the spec's switch point. */
export const PHONE_WIDTH = 520

export const CHART_PAD_T = 30
export const CHART_PAD_B = 26
/** Left and right padding of the chart and overview; the right one holds the "resting" label. */
export function padsFor(phone: boolean) {
  return { padL: phone ? 30 : 36, padR: phone ? 10 : 64 }
}

export const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
/** An end time: "24:00" (or "00:00" after a start) means the end of the day. */
export const endMin = (hhmm: string): number => (hhmm === '24:00' ? 1440 : toMin(hhmm))

/** "2:30 PM" for a minute of the day. */
export function clockMin(m: number): string {
  const total = ((Math.round(m) % 1440) + 1440) % 1440
  const h = Math.floor(total / 60)
  return `${h % 12 || 12}:${String(total % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** "2:00–4:00 PM"; a whole day reads "12:00 AM–12:00 AM" (the shared label would drop the first AM). */
export const rangeText = (a: number, b: number): string => (b - a >= 1440 ? `${clockMin(a)}–${clockMin(b)}` : rangeLabel(a, b))

export type DayModel = {
  mins: Minute[]
  sleep: { s: number; e: number; kind: 'sleep' | 'nap' }[]
  workouts: { s: number; e: number; name: string }[]
  dips: { s: number; e: number; avg: number; around: number; drop: number }[]
  quiet: { s: number; e: number; avg: number } | null
  rhr: number | null
  /** Waking-hours range, and the 24-hour one. */
  waking: Span
  last_synced: string | null
}

export function dayModel(d: HeartRateDay): DayModel {
  const wake = d.waking_window ? toMin(d.waking_window.start) : 360
  const bed = d.waking_window ? endMin(d.waking_window.end) : 1320
  return {
    mins: (d.minutes ?? []).map(([t, a, mn, mx]) => ({ t: toMin(t), a, mn, mx })),
    sleep: (d.sleep ?? []).map((s) => ({ s: toMin(s.start), e: endMin(s.end), kind: s.kind })),
    workouts: (d.workouts ?? [])
      .map((w) => ({ s: toMin(w.start), e: Math.max(endMin(w.end), toMin(w.start) + 5), name: w.name }))
      .sort((a, b) => a.s - b.s),
    dips: (d.dips ?? []).map((x) => ({ s: toMin(x.start), e: endMin(x.end), avg: x.avg, around: x.around, drop: x.drop })),
    quiet: d.quietest_awake ? { s: toMin(d.quietest_awake.start), e: endMin(d.quietest_awake.end), avg: d.quietest_awake.avg } : null,
    rhr: d.resting_hr ?? null,
    waking: [wake, Math.max(bed, wake + 60)],
    last_synced: d.last_synced ?? null,
  }
}

export const fullRange = (m: DayModel, range: Range): Span => (range === '24h' ? [0, 1440] : m.waking)

/** Slot length for the visible span: Auto is every minute up to AUTO_MINUTE_SPAN, else 5 minutes. */
export function stepFor(detail: Detail, span: number): 1 | 5 {
  if (detail === '1') return 1
  if (detail === '5') return 5
  return span <= AUTO_MINUTE_SPAN ? 1 : 5
}

/** Average of the minute averages, lowest of the lows, highest of the highs, per slot of
    `step` minutes inside [t0, t1). */
export function bucketize(mins: Minute[], t0: number, t1: number, step: number): Bucket[] {
  const out: Bucket[] = []
  let cur: { k: number; sum: number; n: number; mn: number; mx: number } | null = null
  const flush = () => {
    if (cur) out.push({ t: cur.k + step / 2, start: cur.k, a: cur.sum / cur.n, mn: cur.mn, mx: cur.mx, n: cur.n })
  }
  for (const m of mins) {
    if (m.t < t0 || m.t >= t1) continue
    const k = Math.floor(m.t / step) * step
    if (!cur || cur.k !== k) {
      flush()
      cur = { k, sum: 0, n: 0, mn: Infinity, mx: -Infinity }
    }
    cur.sum += m.a
    cur.n++
    cur.mn = Math.min(cur.mn, m.mn)
    cur.mx = Math.max(cur.mx, m.mx)
  }
  flush()
  return out
}

/** Two slots further apart than this many minutes (10 minutes missing, or two missing slots) break the line. */
export const gapFor = (step: number): number => Math.max(10, step * 2)

/** Runs of slots with no gap of 10 minutes or more between them. */
export function lineSegments(bs: Bucket[], step: number): Bucket[][] {
  const gap = gapFor(step)
  const segs: Bucket[][] = []
  let cur: Bucket[] = []
  bs.forEach((b, i) => {
    if (i && b.t - bs[i - 1].t > gap) {
      segs.push(cur)
      cur = []
    }
    cur.push(b)
  })
  if (cur.length) segs.push(cur)
  return segs
}

export type Figures = { avg: number; low: Bucket; high: Bucket }

export function figures(mins: Minute[], bs: Bucket[], t0: number, t1: number): Figures | null {
  const vis = mins.filter((m) => m.t >= t0 && m.t < t1)
  if (!vis.length || !bs.length) return null
  return {
    avg: vis.reduce((s, m) => s + m.a, 0) / vis.length,
    low: bs.reduce((a, b) => (b.a < a.a ? b : a)),
    high: bs.reduce((a, b) => (b.a > a.a ? b : a)),
  }
}

/* ---------- zoom ---------- */

/** The top of the zoom stack clamped into the full range; null when nothing of it is left
    (the stack outlives a day step, and the next day's waking hours can differ). */
export function effectiveZoom(stack: Span[], full: Span): Span | null {
  const top = stack[stack.length - 1]
  if (!top) return null
  const a = Math.max(top[0], full[0])
  const b = Math.min(top[1], full[1])
  if (b - a < MIN_SPAN) return null
  if (a <= full[0] && b >= full[1]) return null
  return [a, b]
}

/** A span of width at least MIN_SPAN inside `full`, from two points. */
export function clampSpan(a: number, b: number, full: Span): Span {
  let lo = Math.max(full[0], Math.floor(Math.min(a, b)))
  let hi = Math.min(full[1], Math.ceil(Math.max(a, b)))
  if (hi - lo < MIN_SPAN) {
    hi = Math.min(full[1], lo + MIN_SPAN)
    lo = Math.max(full[0], hi - MIN_SPAN)
  }
  return [lo, hi]
}

/** A window of `width` minutes centred on `t`, kept inside `full`. */
export function centredSpan(t: number, width: number, full: Span): Span {
  const w = Math.min(width, full[1] - full[0])
  const s = Math.max(full[0], Math.min(full[1] - w, t - w / 2))
  return [Math.round(s), Math.round(s + w)]
}

/** Keyboard "+": half the width around the middle. */
export function zoomIn(cur: Span): Span {
  const mid = (cur[0] + cur[1]) / 2
  const w = Math.max(MIN_SPAN, (cur[1] - cur[0]) / 2)
  return [Math.round(mid - w / 2), Math.round(mid + w / 2)]
}

/** Keyboard arrows: slide by a quarter of the width, staying inside `full`. */
export function pan(cur: Span, dir: -1 | 1, full: Span): Span {
  const w = cur[1] - cur[0]
  const shift = Math.max(1, Math.round(w / 4)) * dir
  const a = Math.max(full[0], Math.min(full[1] - w, cur[0] + shift))
  return [a, a + w]
}

/* ---------- axis ---------- */

/** Spacing of the x-axis labels, in minutes, for a visible span. */
export function axisStep(span: number): number {
  return span <= 120 ? 15 : span <= 360 ? 60 : span <= 720 ? 120 : 180
}

export function axisLabel(t: number, step: number): string {
  const h = Math.floor((((t % 1440) + 1440) % 1440) / 60)
  if (step >= 60) return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`
  const m = Math.round(t % 60)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}`
}

/* ---------- layers ---------- */

export const LAYER_KEYS = ['sleep', 'nap', 'work', 'dip', 'quiet'] as const
export type LayerKey = (typeof LAYER_KEYS)[number]
export type Layers = Record<LayerKey, boolean>

export const DEFAULT_LAYERS: Layers = { sleep: true, nap: true, work: true, dip: true, quiet: false }
export const LAYERS_KEY = 'fp-hr-layers'

export const LAYER_DEFS: { key: LayerKey; label: string; color: string; bg: string; dashed?: boolean }[] = [
  { key: 'sleep', label: 'Asleep', color: 'var(--c-sleep)', bg: 'var(--band-sleep)' },
  { key: 'nap', label: 'Naps', color: 'var(--c-nap)', bg: 'var(--band-nap)' },
  { key: 'work', label: 'Workouts', color: 'var(--c-steps)', bg: 'var(--band-work)' },
  { key: 'dip', label: 'Dips', color: 'var(--c-hrv)', bg: 'var(--band-quiet)' },
  { key: 'quiet', label: 'Quietest awake stretch', color: 'var(--c-hrv)', bg: 'transparent', dashed: true },
]

export function loadLayers(): Layers {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(LAYERS_KEY) : null
    const saved = raw ? (JSON.parse(raw) as Partial<Record<LayerKey, unknown>>) : {}
    const out = { ...DEFAULT_LAYERS }
    for (const k of LAYER_KEYS) if (typeof saved[k] === 'boolean') out[k] = saved[k]
    return out
  } catch {
    return { ...DEFAULT_LAYERS }
  }
}

export function saveLayers(l: Layers) {
  try {
    window.localStorage?.setItem(LAYERS_KEY, JSON.stringify(l))
  } catch {
    /* private mode: the choice just isn't remembered */
  }
}

/* ---------- text ---------- */

export function dipsNote(dips: DayModel['dips']): string | null {
  if (!dips.length) return null
  return dips.map((d) => `${rangeText(d.s, d.e)} (${Math.round(d.drop)} bpm below the level around it)`).join(' · ')
}

/** RD-08: the chart in words, for screen readers. */
export function chartSummary(m: DayModel, t0: number, t1: number, f: Figures | null, layers: Layers, step: number): string {
  if (!f) return `Heart rate, ${rangeText(t0, t1)}: no readings in this range.`
  const parts = [
    `Heart rate, ${rangeText(t0, t1)}, ${step === 1 ? 'every minute' : '5-minute averages'}.`,
    `Average ${Math.round(f.avg)} bpm.`,
    `Lowest ${Math.round(f.low.a)} bpm at ${clockMin(f.low.start)}.`,
    `Highest ${Math.round(f.high.a)} bpm at ${clockMin(f.high.start)}.`,
  ]
  if (m.rhr !== null) parts.push(`Resting ${m.rhr} bpm.`)
  if (layers.dip) {
    const dips = m.dips.filter((d) => d.e > t0 && d.s < t1)
    parts.push(dips.length ? `Dips while awake: ${dipsNote(dips)}.` : 'No clear dips while awake in this range.')
  }
  if (layers.quiet && m.quiet) parts.push(`Quietest stretch while awake: ${rangeText(m.quiet.s, m.quiet.e)}, about ${Math.round(m.quiet.avg)} bpm.`)
  return parts.join(' ')
}
