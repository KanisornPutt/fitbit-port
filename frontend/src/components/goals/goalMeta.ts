/* Goal metrics the add-goal flow offers, with their unit, colour family,
   icon and suggested targets, plus the pure history maths (days met,
   streak) the Goals page uses. Direction comes from the backend
   (`Goal.direction`); LOWER_IS_BETTER mirrors backend/app/api/goals.py so the
   add flow can say "lower is better" before a goal exists. */

import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import type { MetricKey } from '../../lib/chart'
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
}

export const GOAL_METRICS: GoalMetric[] = [
  { metric: 'steps', label: 'Steps', noun: 'steps', unit: 'steps', family: 'steps', icon: 'steps', digits: 0, suggestions: [7000, 8000, 10000], accumulates: true },
  { metric: 'active_zone_minutes', label: 'Active zone minutes', noun: 'active-minutes', unit: 'min / week', family: 'steps', icon: 'zone', digits: 0, suggestions: [75, 150, 300], accumulates: true, period: 'week', duration: true },
  { metric: 'active_energy_kcal', label: 'Active energy', noun: 'active-energy', unit: 'kcal', family: 'steps', icon: 'flame', digits: 0, suggestions: [300, 400, 500], accumulates: true },
  { metric: 'total_calories_kcal', label: 'Total calories', noun: 'calories', unit: 'kcal', family: 'main', icon: 'flame', digits: 0, suggestions: [2000, 2300, 2600], accumulates: true },
  { metric: 'resting_heart_rate_bpm', label: 'Resting heart rate', noun: 'resting-heart-rate', unit: 'bpm', family: 'heart', icon: 'heart', digits: 0, suggestions: [65, 60, 55], accumulates: false },
  { metric: 'heart_rate_variability_ms', label: 'HRV', noun: 'HRV', unit: 'ms', family: 'hrv', icon: 'wave', digits: 0, suggestions: [40, 50, 60], accumulates: false },
  { metric: 'sleep_minutes_per_night', label: 'Sleep', note: 'Measured on time asleep', noun: 'sleep', unit: 'min', family: 'sleep', icon: 'moon', digits: 0, suggestions: [420, 450, 480], accumulates: false, duration: true },
]

/** Goals created before the weekly metric existed: a daily active-minutes target. */
const LEGACY_METRICS: GoalMetric[] = [
  { metric: 'active_zone_minutes_total', label: 'Active zone minutes (daily)', noun: 'active-minutes', unit: 'min', family: 'steps', icon: 'zone', digits: 0, suggestions: [], accumulates: true, duration: true },
]

export const LOWER_IS_BETTER = new Set(['resting_heart_rate_bpm'])

export function metaFor(metric: string): GoalMetric {
  return (
    [...GOAL_METRICS, ...LEGACY_METRICS].find((m) => m.metric === metric) ?? {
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
  const max = maxTarget(meta)
  if (max === null) return Number.isNaN(value) || value <= 0 ? 'Enter a target above zero.' : null
  if (Number.isNaN(value) || value <= 0 || value > max) return `Enter a time above 0 and up to ${formatDuration(max)}.`
  return null
}

/** One value in the metric's own words: "7h 30m" for durations, else a number. */
export function formatGoalValue(meta: GoalMetric, v: number): string {
  return meta.duration ? formatDuration(v) : formatNumber(v, meta.digits)
}

export function meets(value: number, target: number, direction: 'higher' | 'lower'): boolean {
  return direction === 'lower' ? value <= target : value >= target
}

export type HistoryDay = { date: string; value: number | null; met: boolean | null; today: boolean }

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
  points: { date: string; value: number }[],
  target: number,
  direction: 'higher' | 'lower',
  endKey: string,
  todayKey: string,
  accumulates: boolean,
  span = 14,
): HistoryStats {
  const byDate = new Map(points.map((p) => [p.date, p.value]))
  const days: HistoryDay[] = []
  for (let i = span - 1; i >= 0; i--) {
    const date = addDays(endKey, -i)
    const value = byDate.get(date) ?? null
    const today = date === todayKey
    let met: boolean | null = value === null ? null : meets(value, target, direction)
    if (today && accumulates && met === false) met = null
    days.push({ date, value, met, today })
  }
  const judgedDays = days.filter((d) => d.met !== null)
  let streak = 0
  let i = days.length - 1
  // Skip a trailing unjudged today (still filling up); any other gap ends the streak.
  if (i >= 0 && days[i].today && days[i].met === null) i--
  for (; i >= 0 && days[i].met === true; i--) streak++
  return { days, judged: judgedDays.length, met: judgedDays.filter((d) => d.met).length, streak }
}
