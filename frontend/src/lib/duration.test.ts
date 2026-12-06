import { describe, expect, it } from 'vitest'
import { dailyToWeekly, formatDuration, formatDurationWords, formatSignedDuration, joinMinutes, splitMinutes, weeklyToDaily } from './duration'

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

describe('splitMinutes / joinMinutes', () => {
  it('round-trips 450 <-> 7 h 30 min', () => {
    expect(splitMinutes(450)).toEqual({ hours: 7, minutes: 30 })
    expect(joinMinutes(7, 30)).toBe(450)
    expect(joinMinutes(splitMinutes(1439).hours, splitMinutes(1439).minutes)).toBe(1439)
  })

  it('treats blank, negative and bad parts as 0', () => {
    expect(splitMinutes(-5)).toEqual({ hours: 0, minutes: 0 })
    expect(joinMinutes(Number.NaN, 45)).toBe(45)
    expect(joinMinutes(-1, 10)).toBe(10)
  })
})

describe('daily and weekly minutes', () => {
  it('converts both ways, rounding to whole minutes', () => {
    expect(weeklyToDaily(150)).toBe(21)
    expect(dailyToWeekly(21)).toBe(147)
    expect(dailyToWeekly(weeklyToDaily(147))).toBe(147)
  })

  it('says short spans in plain words', () => {
    expect(formatDurationWords(21)).toBe('21 min')
    expect(formatDurationWords(90)).toBe('1h 30m')
  })
})
