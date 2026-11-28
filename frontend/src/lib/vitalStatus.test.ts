import { describe, expect, it } from 'vitest'
import type { AnomalyFlag } from './api'
import { vitalStatus } from './vitalStatus'

function flag(overrides: Partial<AnomalyFlag>): AnomalyFlag {
  return {
    flagged: false,
    consecutive_count: 0,
    latest_z: 0,
    status: 'ok',
    baseline: { mean: 60, stddev: 2, n: 28, valid: true },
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
})
