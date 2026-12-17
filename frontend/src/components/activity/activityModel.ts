/* Activity page data shaping and copy (pure, unit-tested). */

import type { Workout } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import { vitalsUrl, workoutZoom } from '../heartrate/hrModel'

export type DayPoint = { date: string; value: number | null }

/** The last `count` calendar days ending today, oldest first, with values. */
export function lastDays(byDate: Record<string, number>, count: number, today = new Date()): DayPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - i))
    const key = localDateKey(d)
    return { date: key, value: byDate[key] ?? null }
  })
}

/** Local wall date of a workout (its ISO string carries the recorded offset). */
export const workoutDate = (w: Workout) => w.start_time.slice(0, 10)

/** The Vitals link for a workout (RA-03): its day, zoomed to it plus the margin. Times are the local clock in the
    ISO string (as formatClock reads them); a workout that ends after midnight is cut at the end of its day. */
export function workoutVitalsUrl(w: Workout): string {
  const day = workoutDate(w)
  // Same minutes as the Vitals chart's bars (backend `_clip`): the start rounds down, the end to the nearest minute.
  const clock = (iso: string, nearest: boolean): number | null => {
    const m = /T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(iso)
    if (!m) return null
    const sec = nearest && m[3] ? Number(m[3]) : 0
    return Number(m[1]) * 60 + Number(m[2]) + (sec >= 30 ? 1 : 0)
  }
  const a = clock(w.start_time, false)
  let b = clock(w.end_time, true)
  if (a === null) return vitalsUrl(day)
  if (b === null || w.end_time.slice(0, 10) > day) b = b === null ? a + 5 : 1440
  const [from, to] = workoutZoom(a, b)
  return vitalsUrl(day, from, to)
}

export function workoutMinutes(w: Workout): number {
  return Math.max(0, (Date.parse(w.end_time) - Date.parse(w.start_time)) / 60000)
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : null
}

/** Distance in km, kcal and steps from the workout's metrics_summary, when present. */
export function workoutStats(w: Workout): { km: number | null; kcal: number | null; steps: number | null } {
  const m = w.metrics_summary ?? {}
  const mm = num(m.distanceMillimeters)
  return { km: mm === null ? null : mm / 1_000_000, kcal: num(m.caloriesKcal), steps: num(m.steps) }
}

export type WorkoutDay = { date: string; workouts: Workout[]; minutes: number }

/** Newest day first; workouts within a day in time order. */
export function groupWorkoutsByDay(workouts: Workout[]): WorkoutDay[] {
  const map: Record<string, Workout[]> = {}
  for (const w of workouts) (map[workoutDate(w)] ??= []).push(w)
  return Object.entries(map)
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, list]) => {
      const sorted = [...list].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))
      return { date, workouts: sorted, minutes: sorted.reduce((n, w) => n + workoutMinutes(w), 0) }
    })
}

export type ActivityKind = 'walk' | 'run' | 'strength' | 'cycle' | 'other'

export function workoutKind(w: Workout): ActivityKind {
  const t = `${w.exercise_type ?? ''} ${w.display_name ?? ''}`.toUpperCase()
  if (/WALK|HIK/.test(t)) return 'walk'
  if (/RUN|JOG/.test(t)) return 'run'
  if (/STRENGTH|WEIGHT|LIFT/.test(t)) return 'strength'
  if (/BIK|CYCL/.test(t)) return 'cycle'
  return 'other'
}

export function workoutName(w: Workout): string {
  if (w.display_name) return w.display_name
  if (!w.exercise_type) return 'Workout'
  const s = w.exercise_type.replace(/_/g, ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export type Headline = { lead: string; em: string; tail: string }

/** Story headline from the finished days of the past week (today excluded). */
export function activityHeadline(week: DayPoint[], goal: number | null): Headline {
  const done = week.filter((p) => p.value !== null) as { date: string; value: number }[]
  if (done.length === 0) return { lead: 'No steps have ', em: 'synced this week', tail: ' yet.' }
  const avg = done.reduce((n, p) => n + p.value, 0) / done.length
  const em = `${formatNumber(avg)} steps a day`
  if (goal === null) return { lead: "You've averaged ", em, tail: ' this week. Set a steps goal to see how that compares.' }
  const met = done.filter((p) => p.value >= goal).length
  const goalPart =
    met === done.length
      ? `the goal met every day`
      : met === 0
        ? `no day reached ${formatNumber(goal)}`
        : `the goal met on ${met} of ${done.length} days`
  return { lead: "You've averaged ", em, tail: ` this week — ${goalPart}.` }
}

/** Monday-start week containing `today`: its seven date keys. */
export function weekDates(today = new Date()): string[] {
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)))
}

export type WeeklyGoalStatus = {
  total: number
  target: number
  /** Even daily pace that would land on the weekly target. */
  pace: number
  met: boolean
  remaining: number
  /** Days of the week still to come, counting today. */
  daysLeft: number
}

/** This week's total against a weekly target (R2-17). Today's partial value
    counts; the week stays open until Sunday, so a shortfall is never a verdict. */
export function weeklyGoalStatus(byDate: Record<string, number>, target: number, today = new Date()): WeeklyGoalStatus {
  const dates = weekDates(today)
  const todayKey = localDateKey(today)
  const total = dates.reduce((sum, d) => sum + (byDate[d] ?? 0), 0)
  return {
    total,
    target,
    pace: target / 7,
    met: total >= target,
    remaining: Math.max(0, target - total),
    daysLeft: dates.filter((d) => d >= todayKey).length,
  }
}
