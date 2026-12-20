/* Goal metrics the add-goal flow offers, with their unit, colour family,
   icon and suggested targets, plus the pure history maths (days met,
   streak) the Goals page uses. Direction comes from the backend
   (`Goal.direction`); LOWER_IS_BETTER mirrors backend/app/api/goals.py so the
   add flow can say "lower is better" before a goal exists (no goal needs it now:
   resting heart rate and HRV are results, not goals). Habit goals (bedtime, wake
   time, and daily goals set to "N days a week") are judged per week. */

import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import type { MetricKey } from '../../lib/chart'
import type { GoalKind } from '../../lib/api'
import type { GoalIconName } from './GoalIcon'

export type GoalMetric = {
  metric: string
  label: string
  /** Short clarification shown under the card title. */
  note?: string
  /** Lower-case noun for sentences: "your steps goal". */
  noun: string
  unit: string
  family: MetricKey
  icon: GoalIconName
  digits: number
  suggestions: number[]
  /** Nightly vitals are final once synced; daily totals fill up during the day. */
  accumulates: boolean
  /** 'week' when the target is a per-week total rather than a daily one. */
  period?: 'week'
  /** Target and values are minutes: shown as "7h 30m" and entered as hours + minutes. */
  duration?: boolean
  /** 'time': the target is a clock time (minutes after midnight): bedtime and wake time. */
  kind?: 'time'
}

export const GOAL_METRICS: GoalMetric[] = [
  { metric: 'steps', label: 'Steps', noun: 'steps', unit: 'steps', family: 'steps', icon: 'steps', digits: 0, suggestions: [7000, 8000, 10000], accumulates: true },
  { metric: 'active_zone_minutes', label: 'Active zone minutes', noun: 'active-minutes', unit: 'min / week', family: 'steps', icon: 'zone', digits: 0, suggestions: [75, 150, 300], accumulates: true, period: 'week', duration: true },
  { metric: 'heart_load', label: 'Heart load · weekly', note: 'Your own Cardio Load-style total', noun: 'heart-load', unit: 'load / week', family: 'heart', icon: 'heart', digits: 0, suggestions: [300, 500, 700], accumulates: true, period: 'week' },
  { metric: 'active_energy_kcal', label: 'Active energy', noun: 'active-energy', unit: 'kcal', family: 'steps', icon: 'flame', digits: 0, suggestions: [300, 400, 500], accumulates: true },
  { metric: 'total_calories_kcal', label: 'Total calories', noun: 'calories', unit: 'kcal', family: 'main', icon: 'flame', digits: 0, suggestions: [2000, 2300, 2600], accumulates: true },
  { metric: 'sleep_minutes_per_night', label: 'Sleep', note: 'Measured on time asleep', noun: 'sleep', unit: 'min', family: 'sleep', icon: 'moon', digits: 0, suggestions: [420, 450, 480], accumulates: false, duration: true },
  { metric: 'bedtime', label: 'Bedtime', note: 'Judged on when you settle down', noun: 'bedtime', unit: '', family: 'sleep', icon: 'moon', digits: 0, suggestions: [1350, 1380, 1410], accumulates: false, kind: 'time' },
  { metric: 'wake_time', label: 'Wake time', note: 'Your final wake-up', noun: 'wake-time', unit: '', family: 'sleep', icon: 'sun', digits: 0, suggestions: [390, 420, 450], accumulates: false, kind: 'time' },
]

/** Goals created before the weekly metric existed: a daily active-minutes target. */
const LEGACY_METRICS: GoalMetric[] = [
  { metric: 'active_zone_minutes_total', label: 'Active zone minutes (daily)', noun: 'active-minutes', unit: 'min', family: 'steps', icon: 'zone', digits: 0, suggestions: [], accumulates: true, duration: true },
]

export const LOWER_IS_BETTER = new Set<string>()

/** `daysAWeek`: active zone minutes judged on N days a week takes a DAILY target in minutes. */
export function metaFor(metric: string, daysAWeek = false): GoalMetric {
  const found = [...GOAL_METRICS, ...LEGACY_METRICS].find((m) => m.metric === metric)
  if (found && daysAWeek && metric === 'active_zone_minutes') {
    return { ...found, unit: 'min', period: undefined, suggestions: [15, 20, 30] }
  }
  return (
    found ?? {
      metric,
      label: metric.replace(/_/g, ' '),
      noun: metric.replace(/_/g, ' '),
      unit: '',
      family: 'main',
      icon: 'target',
      digits: 1,
      suggestions: [],
      accumulates: false,
    }
  )
}

/** Largest sensible target: 24 h a day, or 7 x that for a weekly total. */
export function maxTarget(meta: GoalMetric): number | null {
  if (!meta.duration) return null
  return meta.period === 'week' ? 7 * 1440 : 1440
}

/** Why a target can't be saved, or null when it is fine. */
export function targetProblem(meta: GoalMetric, value: number): string | null {
  if (meta.kind === 'time') return Number.isNaN(value) || value < 0 || value > 1439 ? 'Pick a time of day.' : null
  const max = maxTarget(meta)
  if (max === null) return Number.isNaN(value) || value <= 0 ? 'Enter a target above zero.' : null
  if (Number.isNaN(value) || value <= 0 || value > max) return `Enter a time above 0 and up to ${formatDuration(max)}.`
  return null
}

/** One value in the metric's own words: "7h 30m" for durations, else a number. */
export function formatGoalValue(meta: GoalMetric, v: number): string {
  if (meta.kind === 'time') return formatTimeOfDay(v)
  return meta.duration ? formatDuration(v) : formatNumber(v, meta.digits)
}

/* ---------- Time of day ---------- */

/** Minutes after midnight as a clock time in the app's own 12/24-hour format (the browser locale,
    like the backup time in Settings): 1380 -> "11:00 PM" (or "23:00"). */
export function formatTimeOfDay(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** Just the hour, for chart axes: 1380 -> "11 PM" (or "23"). */
export function formatHourOfDay(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return new Date(2000, 0, 1, Math.floor(m / 60), 0).toLocaleTimeString(undefined, { hour: 'numeric' })
}

/** "23:05" -> 1385. Null for a missing or unreadable time. */
export function parseClock(hhmm: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** 1385 -> "23:05": the value of an <input type="time">. */
export function toTimeInput(minutes: number): string {
  const m = Math.max(0, Math.min(1439, Math.round(minutes)))
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** Where a time sits on the chart's vertical axis, earlier = smaller = higher. Bedtime runs on a
    noon-to-noon clock (00:30 is later than 23:00); wake time on the usual midnight-to-midnight one. */
export function axisValue(metric: string, minutes: number): number {
  return metric === 'bedtime' ? (((minutes - 720) % 1440) + 1440) % 1440 : minutes
}

/** The "Your levers" line for the sleep card: only the goals that exist. Null with none. */
export function leversLine(goals: (KindLike & { target: number; id?: number; created_at?: string })[]): string | null {
  // RD-03: with an every-day and a nights-a-week goal, the every-day one is the lever.
  const bed = referenceGoal(goals, 'bedtime')
  const wake = referenceGoal(goals, 'wake_time')
  const parts = [bed && `bed by ${formatTimeOfDay(bed.target)}`, wake && `up by ${formatTimeOfDay(wake.target)}`].filter(Boolean)
  if (parts.length === 0) return null
  return `Your ${parts.length === 1 ? 'lever' : 'levers'}: ${parts.join(', ')}`
}

export function meets(value: number, target: number, direction: 'higher' | 'lower'): boolean {
  return direction === 'lower' ? value <= target : value >= target
}

export type HistoryDay = { date: string; value: number | null; met: boolean | null; today: boolean; inBed?: number | null }

export type HistoryStats = {
  days: HistoryDay[]
  /** Days judged (has a value and isn't today's still-filling total). */
  judged: number
  met: number
  /** Consecutive met days ending at the latest judged day. */
  streak: number
}

function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/** Lay `points` onto the `span` calendar days ending `endKey` (missing days
    are gaps, which break a streak). Today's accumulating value isn't judged
    unless it already meets the target. */
export function historyStats(
  points: { date: string; value: number; in_bed_minutes?: number | null }[],
  target: number,
  direction: 'higher' | 'lower',
  endKey: string,
  todayKey: string,
  accumulates: boolean,
  span = 14,
): HistoryStats {
  const byDate = new Map(points.map((p) => [p.date, p.value]))
  const inBedByDate = new Map(points.map((p) => [p.date, p.in_bed_minutes ?? null]))
  const days: HistoryDay[] = []
  for (let i = span - 1; i >= 0; i--) {
    const date = addDays(endKey, -i)
    const value = byDate.get(date) ?? null
    const today = date === todayKey
    let met: boolean | null = value === null ? null : meets(value, target, direction)
    if (today && accumulates && met === false) met = null
    days.push({ date, value, met, today, inBed: inBedByDate.get(date) ?? null })
  }
  const judgedDays = days.filter((d) => d.met !== null)
  let streak = 0
  let i = days.length - 1
  // Skip a trailing unjudged today (still filling up); any other gap ends the streak.
  if (i >= 0 && days[i].today && days[i].met === null) i--
  for (; i >= 0 && days[i].met === true; i--) streak++
  return { days, judged: judgedDays.length, met: judgedDays.filter((d) => d.met).length, streak }
}

/* ---------- Goal kinds (Part B) ---------- */

type KindLike = { metric: string; kind?: GoalKind; days_per_week?: number | null }

/** The metadata for one goal (zone minutes on days a week differs from the weekly total). */
export function metaForGoal(g: { metric: string; days_per_week?: number | null }): GoalMetric {
  return metaFor(g.metric, g.days_per_week != null)
}

/** A goal's kind: the backend's `kind`, or worked out from the metric and `days_per_week`. */
export function goalKind(g: KindLike): GoalKind {
  if (g.kind) return g.kind
  if (g.metric === 'bedtime' || g.metric === 'wake_time') return g.days_per_week != null ? 'nights_a_week' : 'every_day'
  if (g.days_per_week != null) return 'days_a_week'
  return WEEKLY_TOTAL_METRICS.has(g.metric) ? 'weekly_total' : 'every_day'
}

/** Metrics whose only kind is a weekly total (zone minutes also offers days a week). */
const WEEKLY_TOTAL_METRICS = new Set(['active_zone_minutes', 'heart_load'])

/** The two kinds the add form offers for a metric (first = the "plain" one), or null when there
    is no choice (bedtime and wake time count nights a week; the legacy daily zone-minutes goal). */
export function kindChoices(metric: string): [GoalKind, GoalKind] | null {
  if (metric === 'heart_load') return null // a weekly total only (D-C7)
  if (metric === 'active_zone_minutes') return ['weekly_total', 'days_a_week']
  if (metric === 'bedtime' || metric === 'wake_time') return ['every_day', 'nights_a_week'] // RD-03
  if (GOAL_METRICS.some((m) => m.metric === metric && m.kind !== 'time')) return ['every_day', 'days_a_week']
  return null
}

export const KIND_LABEL: Record<GoalKind, string> = {
  every_day: 'Every day',
  days_a_week: 'Days a week',
  weekly_total: 'Weekly total',
  nights_a_week: 'Nights a week',
}

/** The kind in a card title: "every day", "weekly total", "5 days a week". Empty when the metric has no choice. */
export function kindSuffix(g: KindLike): string {
  if (!kindChoices(g.metric)) return ''
  const kind = goalKind(g)
  if (kind === 'days_a_week') return g.days_per_week != null ? `${g.days_per_week} ${g.days_per_week === 1 ? 'day' : 'days'} a week` : 'days a week'
  if (kind === 'nights_a_week') return g.days_per_week != null ? `${g.days_per_week} ${g.days_per_week === 1 ? 'night' : 'nights'} a week` : 'nights a week'
  return KIND_LABEL[kind].toLowerCase()
}

/** "Steps · every day", "Active zone minutes · 5 days a week"; just the label for bedtime and wake time. */
export function goalTitle(g: KindLike): string {
  const label = metaForGoal(g).label
  const suffix = kindSuffix(g)
  return suffix ? `${label} · ${suffix}` : label
}

/** The series a goal's history chart reads: zone minutes on days a week uses the daily series. */
export function seriesMetric(g: { metric: string; days_per_week?: number | null }): string {
  return g.metric === 'active_zone_minutes' && g.days_per_week != null ? 'active_zone_minutes_total' : g.metric
}

/** D-G15: the one goal a chart or score uses for a metric: the newest every-day goal (weekly total
    for zone minutes), else the newest days-a-week goal, else undefined. Mirrors the backend's reference_goal. */
export function referenceGoal<T extends KindLike & { id?: number; created_at?: string }>(goals: T[], metric: string): T | undefined {
  const newest = (list: T[]) =>
    list.reduce<T | undefined>((best, g) => {
      if (!best) return g
      const a = g.created_at ?? ''
      const b = best.created_at ?? ''
      return a > b || (a === b && (g.id ?? 0) > (best.id ?? 0)) ? g : best
    }, undefined)
  const mine = goals.filter((g) => g.metric === metric)
  const plain = WEEKLY_TOTAL_METRICS.has(metric) ? 'weekly_total' : 'every_day'
  return newest(mine.filter((g) => goalKind(g) === plain)) ?? newest(mine.filter((g) => goalKind(g) === 'days_a_week' || goalKind(g) === 'nights_a_week'))
}
