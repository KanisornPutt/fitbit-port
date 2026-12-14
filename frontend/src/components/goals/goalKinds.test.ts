import { describe, expect, it } from 'vitest'
import { goalKind, goalTitle, kindChoices, referenceGoal } from './goalMeta'

const g = (id: number, metric: string, created_at: string, days_per_week: number | null = null, kind?: 'every_day' | 'days_a_week' | 'weekly_total') => ({
  id, metric, created_at, days_per_week, ...(kind ? { kind } : {}),
})

describe('goal kinds', () => {
  it('uses the backend kind, else works it out', () => {
    expect(goalKind(g(1, 'steps', 'a'))).toBe('every_day')
    expect(goalKind(g(1, 'steps', 'a', 5))).toBe('days_a_week')
    expect(goalKind(g(1, 'active_zone_minutes', 'a'))).toBe('weekly_total')
    expect(goalKind(g(1, 'active_zone_minutes', 'a', 4))).toBe('days_a_week')
    expect(goalKind(g(1, 'bedtime', 'a', 5))).toBe('nights_a_week')
    expect(goalKind(g(1, 'steps', 'a', null, 'weekly_total'))).toBe('weekly_total')
  })

  it('offers a two-way choice only where there is one', () => {
    expect(kindChoices('steps')).toEqual(['every_day', 'days_a_week'])
    expect(kindChoices('active_zone_minutes')).toEqual(['weekly_total', 'days_a_week'])
    expect(kindChoices('bedtime')).toEqual(['every_day', 'nights_a_week'])
    expect(kindChoices('wake_time')).toEqual(['every_day', 'nights_a_week'])
  })

  it('names the kind in the card title', () => {
    expect(goalTitle(g(1, 'steps', 'a'))).toBe('Steps · every day')
    expect(goalTitle(g(1, 'steps', 'a', 5))).toBe('Steps · 5 days a week')
    expect(goalTitle(g(1, 'active_zone_minutes', 'a'))).toBe('Active zone minutes · weekly total')
    expect(goalTitle(g(1, 'active_zone_minutes', 'a', 5))).toBe('Active zone minutes · 5 days a week')
    expect(goalTitle(g(1, 'bedtime', 'a', 5))).toBe('Bedtime · 5 nights a week')
    expect(goalTitle(g(1, 'wake_time', 'a'))).toBe('Wake time · every day')
    expect(goalKind(g(1, 'bedtime', 'a'))).toBe('every_day')
  })
})

describe('referenceGoal (D-G15)', () => {
  it('prefers every day over days a week, even when the days-a-week goal is newer', () => {
    const goals = [g(1, 'steps', '2026-11-01'), g(2, 'steps', '2026-12-01', 5)]
    expect(referenceGoal(goals, 'steps')?.id).toBe(1)
  })

  it('takes the newest every-day goal', () => {
    const goals = [g(1, 'steps', '2026-11-01'), g(2, 'steps', '2026-12-01')]
    expect(referenceGoal(goals, 'steps')?.id).toBe(2)
  })

  it('falls back to the newest days-a-week goal', () => {
    const goals = [g(1, 'steps', '2026-11-01', 4), g(2, 'steps', '2026-12-01', 5), g(3, 'sleep_minutes_per_night', '2026-12-05')]
    expect(referenceGoal(goals, 'steps')?.id).toBe(2)
  })

  it('uses the weekly total for active zone minutes, then days a week', () => {
    expect(referenceGoal([g(1, 'active_zone_minutes', '2026-12-02', 5), g(2, 'active_zone_minutes', '2026-11-01')], 'active_zone_minutes')?.id).toBe(2)
    expect(referenceGoal([g(1, 'active_zone_minutes', '2026-12-02', 5)], 'active_zone_minutes')?.id).toBe(1)
  })

  it('is undefined with no goal for the metric', () => {
    expect(referenceGoal([g(1, 'steps', 'a')], 'sleep_minutes_per_night')).toBeUndefined()
  })
})
