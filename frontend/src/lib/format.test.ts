import { describe, expect, it } from 'vitest'
import { formatCompact, formatNumber, formatSigned, formatWithUnit, plural } from './format'

describe('formatNumber', () => {
  it('adds thousands separators and rounds away float noise', () => {
    expect(formatNumber(56155)).toBe('56,155')
    expect(formatNumber(13834.86)).toBe('13,835')
    expect(formatNumber(117.93, 1)).toBe('117.9')
  })

  it('drops trailing zeros', () => {
    expect(formatNumber(57.04, 1)).toBe('57')
    expect(formatNumber(8000, 2)).toBe('8,000')
  })

  it('never shows negative zero', () => {
    expect(formatNumber(-0.2)).toBe('0')
  })

  it('shows a dash for missing values', () => {
    expect(formatNumber(null)).toBe('—')
    expect(formatNumber(undefined)).toBe('—')
    expect(formatNumber(Number.NaN)).toBe('—')
  })
})

describe('formatWithUnit / formatSigned / formatCompact / plural', () => {
  it('formats a value with its unit', () => {
    expect(formatWithUnit(61.2, 'bpm')).toBe('61 bpm')
    expect(formatWithUnit(null, 'bpm')).toBe('—')
  })

  it('signs deltas with a real minus', () => {
    expect(formatSigned(1200)).toBe('+1,200')
    expect(formatSigned(-800)).toBe('−800')
    expect(formatSigned(0.2)).toBe('0')
  })

  it('compacts large counts', () => {
    expect(formatCompact(7500)).toBe('7.5k')
    expect(formatCompact(12000)).toBe('12k')
    expect(formatCompact(800)).toBe('800')
    expect(formatCompact(-7500)).toBe('−7.5k')
  })

  it('pluralises without "(s)"', () => {
    expect(plural(1, 'night')).toBe('1 night')
    expect(plural(12, 'day')).toBe('12 days')
  })
})
