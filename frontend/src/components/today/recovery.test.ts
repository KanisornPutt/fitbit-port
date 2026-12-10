import { describe, expect, it } from 'vitest'
import type { RecoveryScale } from '../../lib/api'
import { recoveryWord, subscoreWhy } from './recovery'

const SCALE: RecoveryScale = { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }
const ctx = { sleepAsleepMinutes: null, hrvLatest: null, rhrLatest: null, rhrFlagged: false, hrvFlagged: false }

describe('recoveryWord', () => {
  it('reads a normal day (about 70) as "Normal day"', () => {
    expect(recoveryWord(70, SCALE)).toBe('Normal day')
  })
  it('uses the backend bands for the edges', () => {
    expect(recoveryWord(57.9, SCALE)).toBe('Rest day')
    expect(recoveryWord(58, SCALE)).toBe('Go easy today')
    expect(recoveryWord(63.9, SCALE)).toBe('Go easy today')
    expect(recoveryWord(64, SCALE)).toBe('Normal day')
    expect(recoveryWord(81.9, SCALE)).toBe('Normal day')
    expect(recoveryWord(82, SCALE)).toBe('Ready to push')
  })
})

describe('subscoreWhy', () => {
  it('calls a component near the centre usual, and the edges by the backend bands', () => {
    expect(subscoreWhy('hrv', 70, ctx, SCALE)).toBe('usual')
    expect(subscoreWhy('hrv', 62.9, ctx, SCALE)).toBe('below usual')
    expect(subscoreWhy('hrv', 77, ctx, SCALE)).toBe('above usual')
    expect(subscoreWhy('resting_heart_rate', 55, ctx, SCALE)).toBe('high')
  })
})
