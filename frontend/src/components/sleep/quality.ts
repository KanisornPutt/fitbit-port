/* Sleep score view model (release 0.11): the five parts, their colours, band
   and verdict classes, value formatting, and the plain-language "most points
   lost" line. Pure functions, unit-tested in quality.test.ts. The numbers all
   come from the backend's `quality` object; nothing is scored here. */

import type { SleepBand, SleepMeasure, SleepPart, SleepPartKey, SleepQuality, SleepVerdict } from '../../lib/api'
import { formatDuration } from '../../lib/duration'

export type PartMeta = { key: SleepPartKey; label: string; desc: string; color: string; text: string }

/** One colour per part. Order is the score's display order. */
export const PART_META: PartMeta[] = [
  { key: 'duration', label: 'Duration', desc: 'How long you slept', color: 'var(--c-sleep)', text: 'var(--c-sleep-text)' },
  { key: 'continuity', label: 'Continuity', desc: 'Falling asleep, waking up, stirring', color: 'var(--c-steps)', text: 'var(--c-steps-text)' },
  { key: 'restoration', label: 'Restoration', desc: 'Sleeping heart rate and HRV', color: 'var(--c-heart)', text: 'var(--c-heart-text)' },
  { key: 'depth', label: 'Depth', desc: 'Deep and REM share', color: 'var(--c-hrv)', text: 'var(--c-hrv-text)' },
  { key: 'regularity', label: 'Regularity', desc: 'Bedtime vs your usual', color: 'var(--c-mood)', text: 'var(--c-mood-text)' },
]

export const partMeta = (key: string): PartMeta | undefined => PART_META.find((p) => p.key === key)

/** Chip classes per band / verdict. Low uses ink, never red. */
export const BAND_CLASS: Record<SleepBand, string> = {
  Great: 'bg-good-bg text-good-text',
  Good: 'bg-main-tint text-main-text',
  Fair: 'bg-warn-bg text-warn-text',
  Low: 'bg-ink-tint text-ink-text',
}

/** Colour of a band used as a bar / text (the week view). */
export const BAND_FILL: Record<SleepBand, string> = {
  Great: 'var(--good)',
  Good: 'var(--main)',
  Fair: 'var(--warn)',
  Low: 'var(--ink-text)',
}

/** Colour of a band used as text on a surface or its own light tint. */
export const BAND_TEXT: Record<SleepBand, string> = {
  Great: 'var(--good-text)',
  Good: 'var(--main-text)',
  Fair: 'var(--warn-text)',
  Low: 'var(--ink-text)',
}

/** The calendar's band key, best first. */
export const BAND_LEGEND: { band: SleepBand; range: string }[] = [
  { band: 'Great', range: '85+' },
  { band: 'Good', range: '70–84' },
  { band: 'Fair', range: '60–69' },
  { band: 'Low', range: 'under 60' },
]

export function bandOf(score: number | null | undefined): SleepBand | null {
  if (score == null) return null
  return score >= 85 ? 'Great' : score >= 70 ? 'Good' : score >= 60 ? 'Fair' : 'Low'
}

/** Parts that have a value; a null `points` means "no data, rescaled out". */
export function scoredParts(q: SleepQuality | null | undefined): (SleepPart & { points: number })[] {
  return (q?.parts ?? []).filter((p): p is SleepPart & { points: number } => p.points != null)
}

export function findPart(q: SleepQuality, key: SleepPartKey): SleepPart | undefined {
  return q.parts.find((p) => p.key === key)
}

/** Dial arcs, as fractions of the circle. Missing parts are rescaled out, so the
    present parts' maximums always fill the whole circle (like the score does). */
export function dialSegments(q: SleepQuality): { key: SleepPartKey; start: number; kept: number; span: number }[] {
  const parts = PART_META.map((m) => q.parts.find((p) => p.key === m.key)).filter((p): p is SleepPart & { points: number } => !!p && p.points != null)
  const total = parts.reduce((a, p) => a + p.max, 0)
  if (total <= 0) return []
  let acc = 0
  return parts.map((p) => {
    const seg = { key: p.key, start: acc / total, kept: Math.max(0, p.points) / total, span: p.max / total }
    acc += p.max
    return seg
  })
}

/* ---------- Formatting ---------- */

const DURATION_KEYS = new Set(['time_asleep', 'time_to_sound_sleep'])

/** The value of a measure as shown: "6 min", "2", "17%", "58 bpm", "7h 12m". "—" when missing. */
export function formatMeasureValue(m: SleepMeasure): string {
  if (m.key === 'bedtime' && m.extra) return m.extra
  if (m.value == null) return '—'
  const v = Math.round(m.value)
  if (DURATION_KEYS.has(m.key)) return formatDuration(v)
  const unit = m.unit ?? ''
  if (unit === '%') return `${v}%`
  if (unit === 'min') return v >= 90 ? formatDuration(v) : `${v} min`
  if (unit === '' || unit === 'count') return `${v}`
  return `${v} ${unit}`
}

/** The line under a measure's name: the standard, or "your usual" with the lowest-HR time. */
export function measureSource(m: SleepMeasure): string {
  const parts: string[] = []
  if (m.note) parts.push(m.note)
  else if (m.source === 'usual') parts.push('vs your usual')
  if (m.key !== 'bedtime' && m.extra) parts.push(m.extra)
  return parts.join(' · ')
}

/** Position of a value on a range track, 0-100; null when there's no domain. */
export function trackPct(v: number, domain: [number, number] | null | undefined): number | null {
  if (!domain || domain[1] <= domain[0]) return null
  return Math.max(0, Math.min(100, ((v - domain[0]) / (domain[1] - domain[0])) * 100))
}

export function measuresOf(q: SleepQuality | null | undefined, part: SleepPartKey | 'unscored'): SleepMeasure[] {
  const ms = q?.measures ?? []
  return ms.filter((m) => (part === 'unscored' ? m.part == null || m.part === 'unscored' : m.part === part))
}

export const verdictClass = (v: SleepVerdict | null | undefined): string | null => (v ? BAND_CLASS[v] : null)

/* ---------- Copy ---------- */

/** Why a part lost points, in a few plain words, from the measures the backend sent. */
export function partWhy(q: SleepQuality, key: SleepPartKey): string {
  const by = (k: string) => q.measures.find((m) => m.key === k)
  const n = (k: string) => by(k)?.value ?? null
  const plural = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`
  switch (key) {
    case 'duration': {
      const v = n('time_asleep')
      return v == null ? 'time asleep' : `${formatDuration(v)} asleep`
    }
    case 'continuity': {
      const bits: string[] = []
      if (n('latency') != null) bits.push(`${Math.round(n('latency')!)} min to fall asleep`)
      if (n('full_awakenings') != null) bits.push(`${plural(Math.round(n('full_awakenings')!), 'wake-up', 'wake-ups')} over 5 min`)
      if (n('waso') != null) bits.push(`${Math.round(n('waso')!)} min awake in the night`)
      if (n('restlessness') != null) bits.push(`${Math.round(n('restlessness')!)} short stirs`)
      return bits.length ? bits.join(' · ') : 'falling asleep, waking up, stirring'
    }
    case 'restoration': {
      const bits: string[] = []
      if (n('sleeping_hr') != null) bits.push(`sleeping HR ${Math.round(n('sleeping_hr')!)} bpm`)
      if (n('hrv') != null) bits.push(`HRV ${Math.round(n('hrv')!)} ms`)
      return bits.length ? bits.join(' · ') : 'sleeping heart rate and HRV'
    }
    case 'depth': {
      const bits: string[] = []
      if (n('deep_pct') != null) bits.push(`deep ${Math.round(n('deep_pct')!)}%`)
      if (n('rem_pct') != null) bits.push(`REM ${Math.round(n('rem_pct')!)}%`)
      return bits.length ? bits.join(' · ') : 'deep and REM share'
    }
    case 'regularity': {
      const off = q.bedtime_offset_minutes
      if (off == null) return 'not enough nights yet'
      if (Math.abs(off) < 5) return 'right on your usual bedtime'
      return `bed ${formatDuration(Math.abs(off))} ${off > 0 ? 'later' : 'earlier'} than your usual`
    }
  }
}

/** The parts to name in "Most points lost": the backend's list, else computed from the points. */
export function mostLost(q: SleepQuality): SleepPartKey[] {
  if (q.most_lost) return q.most_lost.slice(0, 2)
  return scoredParts(q)
    .map((p) => ({ key: p.key, lost: p.max - p.points }))
    .filter((p) => p.lost >= 2)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, 2)
    .map((p) => p.key)
}

/** "Most points lost: continuity (…), and regularity (…)." or the full-marks line. */
export function mostLostLine(q: SleepQuality): { lead: string; parts: { key: SleepPartKey; label: string; why: string }[] } {
  const parts = mostLost(q).map((key) => ({ key, label: (partMeta(key)?.label ?? key).toLowerCase(), why: partWhy(q, key) }))
  return parts.length ? { lead: 'Most points lost: ', parts } : { lead: 'Nothing cost you much, a full-marks night.', parts: [] }
}

export const NOTE_GOOD = {
  title: 'Going to bed earlier is a good change.',
  body: 'Regularity drops while your usual is still later; it catches up as earlier nights become your usual.',
}
export const NOTE_WARN = {
  title: 'Earlier than 10 PM.',
  body: "Falling asleep between 10 and 11 PM is linked with the lowest heart risk; much earlier isn't better.",
}

/** The bedtime note shown under "most points lost" (D11). Only when regularity is
    among the parts that lost points, as the line it explains. */
export function bedtimeNote(q: SleepQuality): { tone: 'good' | 'warn'; title: string; body: string } | null {
  if (!q.bedtime_note) return null
  return q.bedtime_note === 'good_change' ? { tone: 'good', ...NOTE_GOOD } : { tone: 'warn', ...NOTE_WARN }
}

export const ADULT_STANDARDS_NOTE = 'Judged against adult (26–64) standards'

/** Alt text for a dial: "Sleep score 80 of 100, Good: duration 35 of 35, ...". */
export function dialLabel(q: SleepQuality): string {
  const bits = scoredParts(q).map((p) => `${(partMeta(p.key)?.label ?? p.key).toLowerCase()} ${Math.round(p.points)} of ${p.max}`)
  return `Sleep score ${q.score ?? '—'} of 100${q.band ? `, ${q.band}` : ''}${bits.length ? `: ${bits.join(', ')}` : ''}`
}
