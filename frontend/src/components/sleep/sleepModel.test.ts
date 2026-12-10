import { describe, expect, it } from 'vitest'
import type { SleepSummary } from '../../lib/api'
import {
  averageHint,
  consistencyHint,
  debtHint,
  groupNights,
  isNap,
  nightMinutes,
  sleepHeadline,
  sleepLede,
  syncedNote,
  windowDates,
} from './sleepModel'

const session = (id: string, night_date: string, duration_minutes: number): SleepSummary => ({
  id,
  night_date,
  duration_minutes,
  start_time: `${night_date}T01:00:00+07:00`,
  end_time: `${night_date}T08:00:00+07:00`,
  type: 'STAGES',
  asleep_minutes: duration_minutes - 5,
  segments: [],
  stage_minutes: {},
  time_to_bed: `${night_date}T01:00:00+07:00`,
  time_in_bed_minutes: duration_minutes,
  interruptions: { count: 1, duration_minutes: 5 },
})

describe('groupNights', () => {
  it('takes the longest session of a wake date as the night and the rest as naps', () => {
    const nights = groupNights([session('nap', '2026-11-23', 57), session('main', '2026-11-23', 335)])
    expect(nights['2026-11-23'].main.id).toBe('main')
    expect(nights['2026-11-23'].naps.map((s) => s.id)).toEqual(['nap'])
    expect(isNap(session('nap', '2026-11-23', 57), nights)).toBe(true)
  })
})

describe('windowDates', () => {
  it('lists the backend window oldest first', () => {
    expect(windowDates({ start: '2026-11-23', end: '2026-11-29', nights: 7 })).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ])
  })
})

describe('syncedNote', () => {
  const window = { start: '2026-11-23', end: '2026-11-29', nights: 7 }
  it('says how many nights synced when one is missing', () => {
    expect(syncedNote(6, window)).toBe('6 of 7 nights synced')
  })
  it('says nothing when every night synced, or the backend is older', () => {
    expect(syncedNote(7, window)).toBeNull()
    expect(syncedNote(undefined, undefined)).toBeNull()
  })
})

describe('stat hints', () => {
  it('describes the 7-day average against the goal', () => {
    expect(averageHint(380, 480)).toEqual({ status: 'warn', text: '1h 40m a night under your 8h goal.' })
    expect(averageHint(495, 480)).toEqual({ status: 'good', text: '15m over your 8h goal.' })
    expect(averageHint(403, 480, true)).toEqual({ status: 'neutral', text: 'Your longer-run norm: about 1h 17m under goal.' })
    expect(averageHint(null, 480).status).toBe('neutral')
  })

  it('puts sleep debt in nights', () => {
    expect(debtHint(601, 480)).toEqual({ status: 'warn', text: "About one full night's sleep owed. Lower is better." })
    expect(debtHint(1000, 480).text).toBe("About 2 full nights' sleep owed. Lower is better.")
    expect(debtHint(100, 480).status).toBe('neutral')
    expect(debtHint(0, 480)).toEqual({ status: 'good', text: 'No sleep owed this week.' })
  })

  it('explains bedtime consistency with a ±30m target', () => {
    expect(consistencyHint(20).status).toBe('good')
    expect(consistencyHint(41)).toEqual({ status: 'neutral', text: 'Fairly steady. Steady is under ±30m.' })
    expect(consistencyHint(178)).toEqual({ status: 'warn', text: 'Bedtimes vary widely. Steady is under ±30m.' })
  })
})

describe('sleepHeadline', () => {
  it('leads with the 7-day average and its gap to goal', () => {
    expect(
      sleepHeadline({ avg_asleep_minutes_7d: 379.8, goal_minutes_per_night: 480, bedtime_consistency_stddev_minutes_7d: 40.7 }),
    ).toEqual({ lead: "You've averaged ", em: '6h 20m asleep a night', tail: ' this week — 1h 40m under your goal, with bedtimes wandering by ±41m.' })
  })

  it('handles a met goal, steady bedtimes and no data', () => {
    expect(
      sleepHeadline({ avg_asleep_minutes_7d: 490, goal_minutes_per_night: 480, bedtime_consistency_stddev_minutes_7d: 20 }).tail,
    ).toBe(' this week — right at or above your goal, with steady bedtimes.')
    expect(
      sleepHeadline({ avg_asleep_minutes_7d: null, goal_minutes_per_night: 480, bedtime_consistency_stddev_minutes_7d: null }).em,
    ).toBe('synced this week')
  })
})

describe('sleepLede', () => {
  it('counts goal nights, notes naps and names the unsynced night', () => {
    const nights = groupNights([
      session('a', '2026-11-27', 409),
      session('b', '2026-11-28', 413),
      session('nap', '2026-11-28', 40),
      session('c', '2026-11-26', 500),
    ])
    expect(sleepLede(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'], nights, 480)).toBe(
      "Only Thu, Nov 26 reached 8h (8h 15m). One nap logged, not counted in the averages. Sun, Nov 29 hasn't synced, so the 7-day figures average the other 3.",
    )
  })

  it('names the longest night when none reached the goal', () => {
    const nights = groupNights([session('a', '2026-11-27', 409), session('b', '2026-11-28', 444)])
    expect(sleepLede(['2026-11-27', '2026-11-28'], nights, 480)).toBe(
      'None of these nights reached 8h; the longest was Sat, Nov 28 at 7h 19m.',
    )
  })
})

describe('nightMinutes', () => {
  it('is time asleep when the night has stages, else time in bed', () => {
    expect(nightMinutes({ asleep_minutes: 390, duration_minutes: 480 })).toBe(390)
    expect(nightMinutes({ asleep_minutes: null, duration_minutes: 480 })).toBe(480)
  })
})
