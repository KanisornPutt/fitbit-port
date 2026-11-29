import { describe, expect, it } from 'vitest'
import {
  formatClock,
  formatDay,
  formatMonth,
  formatShortDate,
  formatWeekday,
  localDateKey,
  parseDateKey,
} from './dates'

describe('localDateKey', () => {
  it('uses the local calendar date, not the UTC one', () => {
    const earlyMorning = new Date(2026, 10, 29, 1, 30)
    expect(localDateKey(earlyMorning)).toBe('2026-11-29')
  })

  it('zero-pads month and day', () => {
    expect(localDateKey(new Date(2026, 0, 5, 12))).toBe('2026-01-05')
  })
})

describe('date formatters', () => {
  it('reads date keys as local dates (no UTC shift)', () => {
    const d = parseDateKey('2026-11-29')
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 10, 29])
  })

  it('uses one day format everywhere', () => {
    expect(formatDay('2026-11-29')).toBe('Sun, Nov 29')
    expect(formatDay('2026-11-27T00:57:00+07:00')).toBe('Fri, Nov 27')
    expect(formatShortDate('2026-11-02')).toBe('Nov 2')
    expect(formatWeekday('2026-11-28')).toBe('Sat')
    expect(formatMonth('2026-11-01')).toBe('November 2026')
  })

  it('formats clock times as recorded', () => {
    expect(formatClock('2026-11-27T00:57:00+07:00')).toBe('12:57 AM')
    expect(formatClock('2026-11-27T07:46:00+07:00')).toBe('7:46 AM')
    expect(formatClock('2026-11-27T19:05:00+07:00')).toBe('7:05 PM')
    expect(formatClock('2026-11-27T12:00:00+07:00')).toBe('12:00 PM')
  })
})
