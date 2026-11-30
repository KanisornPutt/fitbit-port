import { describe, expect, it } from 'vitest'
import type { AnomalyFlag } from './api'
import { VITAL_STATUS_WORDS, nightsOutside, outsideWord, usualRange, vitalStatus } from './vitalStatus'

function flag(overrides: Partial<AnomalyFlag>): AnomalyFlag {
  return {
    flagged: false,
    consecutive_count: 0,
    latest_z: 0,
    status: 'ok',
    baseline: { mean: 60, stddev: 2, n: 28, valid: true },
    direction: 'above',
    z_threshold: 2,
    usual_range: { low: 56, high: 64 },
    ...overrides,
  }
}

describe('vitalStatus (backlog C4)', () => {
  it('is never green for a metric FR-013 flags', () => {
    expect(vitalStatus(flag({ flagged: true, consecutive_count: 3 }))).toBe('red')
  })

  it('is green only when the flag is computed and clear', () => {
    expect(vitalStatus(flag({}))).toBe('green')
  })

  it('is neutral while the baseline is still building or missing', () => {
    expect(vitalStatus(flag({ status: 'insufficient_baseline' }))).toBe('muted')
    expect(vitalStatus(undefined)).toBe('muted')
  })

  it('has words for every status', () => {
    expect(VITAL_STATUS_WORDS).toEqual({ green: 'Within usual', red: 'Outside usual', muted: 'Baseline building' })
  })
})

describe('usualRange', () => {
  it('is the usual range the API returns, the band a night must leave to count towards a flag', () => {
    expect(usualRange(flag({}))).toEqual({ low: 56, high: 64 })
    expect(usualRange(flag({ usual_range: { low: 10, high: 20 } }))).toEqual({ low: 10, high: 20 })
  })

  it('is null while the baseline is building', () => {
    expect(usualRange(flag({ status: 'insufficient_baseline' }))).toBeNull()
    expect(usualRange(flag({ usual_range: null }))).toBeNull()
    expect(usualRange(undefined)).toBeNull()
  })
})

describe('nightsOutside / outsideWord', () => {
  it('counts the running streak, flagged or not yet', () => {
    expect(nightsOutside(flag({ flagged: true, consecutive_count: 4 }))).toBe(4)
    expect(nightsOutside(flag({ consecutive_count: 1 }))).toBe(1)
    expect(nightsOutside(flag({ status: 'insufficient_baseline', consecutive_count: 0 }))).toBe(0)
  })

  it('words the direction that counts as worse', () => {
    expect(outsideWord(flag({ direction: 'above' }))).toBe('Above usual')
    expect(outsideWord(flag({ direction: 'below' }))).toBe('Below usual')
  })
})
