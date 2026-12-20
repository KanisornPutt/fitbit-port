/* Heart load (0.13) pure helpers: the four statuses with their colours and words, the band bar's geometry,
   the lines under the headline, and the Insights finding texts. No React here, so it is easy to test. */

import type { HeartLoadFinding, HeartLoadStatus, HeartLoadWeek } from '../../lib/api'
import { formatNumber } from '../../lib/format'

export const STATUS_ORDER: HeartLoadStatus[] = ['under', 'maintaining', 'building', 'too_much']

export const STATUS_INFO: Record<HeartLoadStatus, { label: string; fill: string; text: string }> = {
  under: { label: 'Under your usual', fill: 'var(--st-under)', text: 'var(--st-under-text)' },
  maintaining: { label: 'Maintaining', fill: 'var(--st-maintaining)', text: 'var(--st-maintaining-text)' },
  building: { label: 'Building fitness', fill: 'var(--st-building)', text: 'var(--st-building-text)' },
  too_much: { label: 'Too much too fast', fill: 'var(--st-too-much)', text: 'var(--st-too-much-text)' },
}

/** The words of a status chip: "Maintaining", or "Heading for: Maintaining" while the week is still running. */
export function statusChipText(week: Pick<HeartLoadWeek, 'status' | 'partial'>): string | null {
  if (!week.status) return null
  const label = STATUS_INFO[week.status].label
  return week.partial ? `Heading for: ${label}` : label
}

/** The % of the usual week, rounded; null without a target. */
export const pctText = (pct: number | null): string => (pct === null ? '–' : `${Math.round(pct)}%`)

/** The band bar runs 0–200%; anything over is capped at the end and marked with "›". */
export const BAR_MAX = 200
export const BANDS: { from: number; to: number; status: HeartLoadStatus }[] = [
  { from: 0, to: 80, status: 'under' },
  { from: 80, to: 110, status: 'maintaining' },
  { from: 110, to: 150, status: 'building' },
  { from: 150, to: BAR_MAX, status: 'too_much' },
]
/** The edges named under the bar when it is narrow. */
export const EDGES = [80, 110, 150]

/** Where a % sits on the bar, 0–1 (capped at the end). */
export const barFraction = (pct: number) => Math.min(Math.max(pct, 0), BAR_MAX) / BAR_MAX

/** "Heart load 112%" label over the marker: "212% ›" when over the end of the bar. */
export const markerText = (pct: number) => `${Math.round(pct)}%${pct > BAR_MAX ? ' ›' : ''}`

export const daysLeftText = (n: number) => (n <= 0 ? 'last day of the week' : `${n} ${n === 1 ? 'day' : 'days'} left`)

/** The line under the headline: what is left to the usual week, or that the week is done. Null without a target. */
export function toGoLine(week: Pick<HeartLoadWeek, 'partial' | 'target' | 'to_go' | 'days_left'>): string | null {
  if (week.target === null) return null
  if (!week.partial) return 'Week done'
  if ((week.to_go ?? 0) <= 0) return 'Past your usual week already'
  return `${formatNumber(Math.round(week.to_go as number))} to go to your usual week · ${daysLeftText(week.days_left)}`
}

/** "Dec 7" from a YYYY-MM-DD key (the week's Monday). */
export function shortDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export const weekRange = (w: Pick<HeartLoadWeek, 'start' | 'end'>) => `${shortDay(w.start)} – ${shortDay(w.end)}`

/** Capped to the bar's end where the marker sits; a status colour for a week with none is grey. */
export const statusFill = (s: HeartLoadStatus | null) => (s ? STATUS_INFO[s].fill : 'var(--rule-strong)')

/* ---------- Insights findings (D-C8) ---------- */

export type FindingView = { title: string; text: string; note: string; status: HeartLoadStatus }

const FINDING_STATUS: Record<HeartLoadFinding['kind'], HeartLoadStatus> = {
  spike_recovery_dropping: 'too_much',
  high_recovering_well: 'building',
  below_usual_3_weeks: 'under',
}

export const FINDING_TITLE: Record<HeartLoadFinding['kind'], string> = {
  spike_recovery_dropping: 'Load spike, recovery dropping',
  high_recovering_well: 'Load high, recovering well',
  below_usual_3_weeks: 'Below your usual for 3 weeks',
}

export const findingStatus = (f: HeartLoadFinding): HeartLoadStatus => FINDING_STATUS[f.kind]

/** The finding for a week in words, with the numbers. `normal` = your normal recovery score. Never certain: "risk", "may". */
export function findingView(f: HeartLoadFinding, week: Pick<HeartLoadWeek, 'partial'>, normal: number): FindingView {
  const pct = Math.round(f.pct)
  const rec = f.recovery.map((r) => Math.round(r))
  const below = f.recovery.filter((r) => r < normal).length
  const now = week.partial
  const recNote = rec.length ? `Recovery${now ? '' : ' that week'}, last ${rec.length} ${rec.length === 1 ? 'day' : 'days'}: ${rec.join(', ')} (your normal ${Math.round(normal)})` : ''
  let text: string
  let note = recNote
  if (f.kind === 'spike_recovery_dropping') {
    text = `${now ? "This week's" : "That week's"} heart load ${now ? 'is' : 'was'} ${pct}% of your usual, and your recovery was below your normal on ${below} of the last ${rec.length} days. That combination raises the risk of overdoing it: an easy day or two would help.`
  } else if (f.kind === 'high_recovering_well') {
    text = `${now ? "You're" : 'You were'} at ${pct}% of your usual week and your recovery ${now ? 'is holding' : 'held'} at or above your normal. That's how fitness builds.`
  } else {
    const list = f.weeks_pct.map((p) => `${Math.round(p)}%`).join(', ')
    text = `${now ? 'The last 3 weeks were' : 'That week and the 2 before it were'} all under 80% of your usual heart load (${list}). Your fitness may start to slip; the target will come down slowly too.`
    note = ''
  }
  return { title: FINDING_TITLE[f.kind], text, note, status: findingStatus(f) }
}
