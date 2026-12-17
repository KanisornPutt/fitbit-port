import { describe, expect, it } from 'vitest'
import type { Workout } from '../../lib/api'
import { activityHeadline, groupWorkoutsByDay, lastDays, weeklyGoalStatus, workoutKind, workoutMinutes, workoutName, workoutStats, workoutVitalsUrl } from './activityModel'

const workout = (id: string, start: string, end: string, exercise_type = 'WALKING', metrics: Record<string, unknown> | null = null): Workout => ({
  id,
  start_time: start,
  end_time: end,
  exercise_type,
  display_name: null,
  metrics_summary: metrics,
})

describe('lastDays', () => {
  it('lists days ending today with nulls for gaps', () => {
    const pts = lastDays({ '2026-11-29': 1605 }, 3, new Date(2026, 10, 30))
    expect(pts).toEqual([
      { date: '2026-11-28', value: null },
      { date: '2026-11-29', value: 1605 },
      { date: '2026-11-30', value: null },
    ])
  })
})

describe('workouts', () => {
  const walk = workout('w', '2026-11-27T21:11:00+07:00', '2026-11-27T21:30:00+07:00', 'WALKING', {
    distanceMillimeters: 1057500,
    caloriesKcal: 123,
    steps: '1471',
  })
  const lift = workout('s', '2026-11-27T18:20:40+07:00', '2026-11-27T20:09:15+07:00', 'STRENGTH_TRAINING')

  it('reads duration, distance and calories', () => {
    expect(workoutMinutes(walk)).toBe(19)
    expect(workoutStats(walk)).toEqual({ km: 1.0575, kcal: 123, steps: 1471 })
    expect(workoutStats(lift)).toEqual({ km: null, kcal: null, steps: null })
  })

  it('picks an icon kind and a readable name', () => {
    expect(workoutKind(walk)).toBe('walk')
    expect(workoutKind(lift)).toBe('strength')
    expect(workoutName(lift)).toBe('Strength training')
  })

  it('groups by local day, newest day first, in time order within a day', () => {
    const days = groupWorkoutsByDay([walk, workout('x', '2026-11-26T08:00:00+07:00', '2026-11-26T08:10:00+07:00'), lift])
    expect(days.map((d) => d.date)).toEqual(['2026-11-27', '2026-11-26'])
    expect(days[0].workouts.map((w) => w.id)).toEqual(['s', 'w'])
    expect(Math.round(days[0].minutes)).toBe(128)
  })
})

describe('activityHeadline', () => {
  const week = [3922, 12439, 9142, 6824, 10455, 11106, 5362].map((value, i) => ({ date: `2026-11-${22 + i}`, value }))

  it('gives the average and how many days met the goal', () => {
    expect(activityHeadline(week, 8000)).toEqual({
      lead: "You've averaged ",
      em: '8,464 steps a day',
      tail: ' this week — the goal met on 4 of 7 days.',
    })
  })

  it('handles no goal and no data', () => {
    expect(activityHeadline(week, null).tail).toBe(' this week. Set a steps goal to see how that compares.')
    expect(activityHeadline([{ date: '2026-11-29', value: null }], 8000).em).toBe('synced this week')
  })
})

describe('weeklyGoalStatus', () => {
  const wed = new Date(2026, 10, 25) // Wed 25 Nov 2026

  it('sums the Monday-start week to date and judges it against the weekly target', () => {
    const byDate = { '2026-11-22': 90, '2026-11-23': 40, '2026-11-24': 50, '2026-11-25': 30 }
    const s = weeklyGoalStatus(byDate, 150, wed)
    expect(s.total).toBe(120) // the Sunday before (22nd) is last week
    expect(s.met).toBe(false)
    expect(s.remaining).toBe(30)
    expect(s.daysLeft).toBe(5)
    expect(s.pace).toBeCloseTo(21.43, 1)
  })

  it('is met once the week reaches the target', () => {
    expect(weeklyGoalStatus({ '2026-11-23': 100, '2026-11-25': 60 }, 150, wed).met).toBe(true)
  })
})

describe('workoutVitalsUrl (RA-03)', () => {
  it('opens that day on Vitals, zoomed to the workout plus the margin, by its local clock', () => {
    expect(workoutVitalsUrl(workout('a', '2026-12-10T17:40:00+07:00', '2026-12-10T18:25:00+07:00'))).toBe('/vitals?day=2026-12-10&from=17:35&to=18:30')
  })
  it('rounds the end to the nearest minute, as the Vitals chart does, so the link opens the workout view', () => {
    // 20:18:10 to 21:14:40 is 20:18 to 21:15 on the chart: 57 min, margin 6.
    expect(workoutVitalsUrl(workout('a', '2026-12-10T20:18:10+07:00', '2026-12-10T21:14:40+07:00'))).toBe('/vitals?day=2026-12-10&from=20:12&to=21:21')
  })
  it('cuts a workout that runs past midnight at the end of its day', () => {
    expect(workoutVitalsUrl(workout('a', '2026-12-10T23:30:00+07:00', '2026-12-11T00:20:00+07:00'))).toBe('/vitals?day=2026-12-10&from=23:25&to=24:00')
  })
})
