import { describe, expect, it } from 'vitest'
import { localDateKey } from './dates'

describe('localDateKey', () => {
  it('uses the local calendar date, not the UTC one', () => {
    const earlyMorning = new Date(2026, 10, 29, 1, 30)
    expect(localDateKey(earlyMorning)).toBe('2026-11-29')
  })

  it('zero-pads month and day', () => {
    expect(localDateKey(new Date(2026, 0, 5, 12))).toBe('2026-01-05')
  })
})
