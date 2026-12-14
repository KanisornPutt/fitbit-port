/* Goals-page API helpers. Page-local so lib/api.ts stays untouched: the goal
   shape adds the weekly fields (`period`, `daily`), and the update/delete
   calls and the goal-metric series live here. */

import { type Goal, type MetricSummary, fetchTrend } from '../../lib/api'

export type GoalDay = { date: string; value: number | null }

/** 0.12.2 RPW-01: one completed week of a weekly goal, judged against today's target. */
export type PastWeek = { start: string; end: string; total: number | null; days_with_data: number; met: boolean | null }

export type GoalFull = Goal & {
  /** 'week' for weekly goals (active zone minutes): the target is a per-week total. */
  period?: 'day' | 'week'
  /** Monday of the week being measured (weekly goals). */
  period_start?: string | null
  /** The 7 days of that week with their value so far (weekly goals). */
  daily?: GoalDay[] | null
  /** The last 8 completed weeks, oldest first (weekly goals; the coach reads these). */
  past_weeks?: PastWeek[]
  /** Last Monday-to-Sunday week with its days, for the "Last week" tab (weekly goals). */
  last_week?: { start: string; end: string; daily: GoalDay[]; total: number | null; met: boolean | null }
}

export async function fetchGoalsFull(): Promise<{ goals: GoalFull[] }> {
  const res = await fetch('/api/goals')
  if (!res.ok) throw new Error('failed to load goals')
  return res.json()
}

export async function updateGoal({ id, target }: { id: number; target: number }): Promise<GoalFull> {
  const res = await fetch(`/api/goals/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target }),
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

/** Goal metrics /api/trends doesn't know; served by /api/goals/series. */
const GOAL_SERIES_METRICS = new Set(['sleep_minutes_per_night', 'active_zone_minutes'])

export async function fetchGoalSeries(metric: string, days = 28): Promise<MetricSummary> {
  if (!GOAL_SERIES_METRICS.has(metric)) return fetchTrend(metric, days)
  const res = await fetch(`/api/goals/series?metric=${metric}&days=${days}`)
  if (!res.ok) throw new Error(`failed to load series for ${metric}`)
  return res.json()
}
