/* Goals-page API helpers. Page-local so lib/api.ts stays untouched: the goal
   shape adds the weekly fields (`period`, `daily`), and the update/delete
   calls and the goal-metric series live here. */

import { type Goal, type MetricSummary, fetchTrend } from '../../lib/api'

export type GoalStatus = 'hit' | 'miss' | 'no_data' | 'to_come'

/** `status` and `in_bed_minutes` come with the habit (days a week) goals and the sleep goal. */
export type GoalDay = { date: string; value: number | null; status?: GoalStatus; in_bed_minutes?: number | null }

/** One night of a bedtime or wake-time goal. `time` is the settle time (bedtime) or the final
    wake-up; `asleep_time` is when you fell asleep (bedtime only). Times are "HH:MM". */
export type TimeNight = { date: string; time: string | null; asleep_time: string | null; status: GoalStatus }

/** One completed week of a habit goal (a time goal or a days-a-week daily goal). `met` is null
    when the week has no night or day with data. */
export type HabitWeek = { start: string; end: string; nights?: TimeNight[]; daily?: GoalDay[]; hits: number; needed: number; met: boolean | null }

/** RG-05: a result shown next to the goals, never scored. */
export type GoalResult = {
  key: string
  label: string
  unit: string
  better: 'higher' | 'lower'
  this_week: number | null
  last_week: number | null
  usual_low: number | null
  usual_high: number | null
  word: 'steady' | 'better' | 'worse' | null
}

/** 0.12.2 RPW-01: one completed week of a weekly goal, judged against today's target. */
export type PastWeek = { start: string; end: string; daily: GoalDay[]; total: number | null; days_with_data: number; met: boolean | null }

export type GoalFull = Goal & {
  /** 'week' for weekly goals (active zone minutes): the target is a per-week total. */
  period?: 'day' | 'week'
  /** Monday of the week being measured (weekly goals). */
  period_start?: string | null
  /** The 7 days of that week with their value so far (weekly goals). */
  daily?: GoalDay[] | null
  /** The last 8 completed weeks, oldest first (weekly goals): the "Last weeks" tab. */
  past_weeks?: PastWeek[] | HabitWeek[]
  /** Habit goals (a time goal, or a daily goal judged on N days a week): the week so far. */
  hits?: number
  needed?: number
  /** Time goals: the 7 nights of this week and the last 14 nights, oldest first. */
  nights?: TimeNight[]
  recent?: TimeNight[]
  /** Every-day time goals: nights judged out of the last 14. */
  judged?: number
}

export type GoalsResponse = { goals: GoalFull[]; results?: GoalResult[] }

export const isTimeGoal = (g: { metric: string }) => g.metric === 'bedtime' || g.metric === 'wake_time'
/** RD-01: a bedtime / wake time goal judged every night (no nights a week). */
export const isEveryDayTime = (g: GoalFull) => isTimeGoal(g) && g.days_per_week == null
/** A goal judged by hits out of N a week: a time goal, or a daily goal with days a week on. */
export const isHabitGoal = (g: GoalFull) => g.period === 'week' && g.needed != null
/** The weekly total goal (active zone minutes): a per-week sum, not hits. */
export const isTotalWeekly = (g: GoalFull) => g.period === 'week' && !!g.daily && g.needed == null

export async function fetchGoalsFull(): Promise<GoalsResponse> {
  const res = await fetch('/api/goals')
  if (!res.ok) throw new Error('failed to load goals')
  return res.json()
}

/** `days_per_week` is only sent when it changes, and is always a number: a goal never changes kind. */
export async function updateGoal({ id, target, days_per_week }: { id: number; target: number; days_per_week?: number }): Promise<GoalFull> {
  const res = await fetch(`/api/goals/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(days_per_week === undefined ? { target } : { target, days_per_week }),
  })
  if (!res.ok) throw new Error('failed to update goal')
  return res.json()
}

/** Save the full goal order (every goal id, first to last). */
export async function saveGoalOrder(ids: number[]): Promise<void> {
  const res = await fetch('/api/goals/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
  if (!res.ok) throw new Error('failed to save goal order')
}

export async function deleteGoal(id: number): Promise<void> {
  const res = await fetch(`/api/goals/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('failed to delete goal')
}

/** Weeks met in a row, newest first: the finished weeks, plus this one when it is already met. */
export function weeksMetRun(weeks: HabitWeek[], thisWeekMet: boolean | null | undefined): number {
  let run = 0
  for (let i = weeks.length - 1; i >= 0 && weeks[i].met === true; i--) run++
  return thisWeekMet ? run + 1 : run
}

/** Goal metrics /api/trends doesn't know; served by /api/goals/series. */
const GOAL_SERIES_METRICS = new Set(['sleep_minutes_per_night', 'active_zone_minutes'])

export async function fetchGoalSeries(metric: string, days = 28): Promise<MetricSummary> {
  if (!GOAL_SERIES_METRICS.has(metric)) return fetchTrend(metric, days)
  const res = await fetch(`/api/goals/series?metric=${metric}&days=${days}`)
  if (!res.ok) throw new Error(`failed to load series for ${metric}`)
  return res.json()
}
