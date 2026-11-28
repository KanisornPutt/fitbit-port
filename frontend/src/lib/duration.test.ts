import { describe, expect, it } from 'vitest'
import { formatDuration, formatSignedDuration } from './duration'

describe('formatDuration', () => {
  it('shows hours and minutes', () => {
    expect(formatDuration(443)).toBe('7h 23m')
  })

  it('shows minutes only under an hour', () => {
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(0)).toBe('0m')
  })

  it('drops zero minutes on whole hours', () => {
    expect(formatDuration(480)).toBe('8h')
  })

  it('rounds fractional minutes', () => {
    expect(formatDuration(346.3)).toBe('5h 46m')
    expect(formatDuration(59.6)).toBe('1h')
  })
})

describe('formatSignedDuration', () => {
  it('signs positive, negative and zero deltas', () => {
    expect(formatSignedDuration(30)).toBe('+30m')
    expect(formatSignedDuration(-72)).toBe('-1h 12m')
    expect(formatSignedDuration(0)).toBe('+0m')
  })
})
