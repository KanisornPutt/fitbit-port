import { describe, expect, it } from 'vitest'
import { makePin, rangeOf, vitalValues } from './pins'

describe('makePin', () => {
  it('keeps the visible numbers and drops empty values (never sends a missing value as 0)', () => {
    const p = makePin('Recovery · 66', { score: 66, hrv: null, rhr: undefined, note: '', dash: '—', bad: NaN, zero: 0 }, { metric: 'recovery', range: 'latest night' })
    expect(p).toEqual({ label: 'Recovery · 66', metric: 'recovery', range: 'latest night', values: { score: 66, zero: 0 } })
  })

  it('keeps labels within the server limit of 80 characters', () => {
    expect(makePin('x'.repeat(200), {}).label).toHaveLength(80)
  })
})

describe('vitalValues / rangeOf', () => {
  it('formats a vital with units and its usual range', () => {
    const s = { metric: 'rhr', points: [], latest: 58.2, avg_7d: 57.9, avg_28d: null }
    expect(vitalValues(s, 'bpm', { low: 53, high: 60.4 })).toEqual({ latest: '58 bpm', avg_7d: '58 bpm', avg_28d: null, usual_range: '53–60 bpm' })
  })
  it('names the first and last date', () => {
    expect(rangeOf(['2026-12-03', '2026-12-01', '2026-12-02'])).toBe('2026-12-01 to 2026-12-03')
    expect(rangeOf([])).toBeUndefined()
  })
})
