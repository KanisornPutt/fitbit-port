import { describe, expect, it } from 'vitest'
import type { HabitWeek } from './goalApi'
import { weeksMetRun } from './goalApi'
import { axisValue, formatTimeOfDay, leversLine, parseClock, toTimeInput } from './goalMeta'

describe('clock helpers', () => {
  it('parses and writes HH:MM', () => {
    expect(parseClock('23:05')).toBe(1385)
    expect(parseClock('00:00')).toBe(0)
    expect(parseClock(null)).toBeNull()
    expect(parseClock('nope')).toBeNull()
    expect(toTimeInput(1385)).toBe('23:05')
    expect(toTimeInput(0)).toBe('00:00')
  })

  it('formats a time of day for the locale', () => {
    expect(formatTimeOfDay(0)).toMatch(/^(12:00 AM|00:00)$/)
    expect(formatTimeOfDay(23 * 60 + 5)).toMatch(/^(11:05 PM|23:05)$/)
  })
})

describe('the noon-to-noon axis (D-G6)', () => {
  it('puts 00:30 after 23:00 for bedtime, and 11:59 after 12:01 on the other side of noon', () => {
    expect(axisValue('bedtime', 23 * 60)).toBeLessThan(axisValue('bedtime', 30))
    expect(axisValue('bedtime', 22 * 60 + 30)).toBeLessThan(axisValue('bedtime', 23 * 60))
    expect(axisValue('bedtime', 12 * 60)).toBe(0)
    expect(axisValue('bedtime', 11 * 60 + 59)).toBe(1439)
  })

  it('leaves wake time on the midnight-to-midnight clock', () => {
    expect(axisValue('wake_time', 6 * 60 + 30)).toBe(390)
    expect(axisValue('wake_time', 7 * 60)).toBeGreaterThan(axisValue('wake_time', 6 * 60 + 30))
  })
})

describe('weeksMetRun', () => {
  const w = (met: boolean | null): HabitWeek => ({ start: '2026-12-07', end: '2026-12-13', hits: 5, needed: 5, met })
  it('counts met weeks ending with the newest, plus this week when it is already met', () => {
    expect(weeksMetRun([w(false), w(true), w(true)], false)).toBe(2)
    expect(weeksMetRun([w(false), w(true), w(true)], true)).toBe(3)
    expect(weeksMetRun([w(true), w(false)], true)).toBe(1)
    expect(weeksMetRun([w(true), w(null)], false)).toBe(0)
    expect(weeksMetRun([], null)).toBe(0)
  })
})

describe('leversLine', () => {
  it('names only the goals that exist', () => {
    expect(leversLine([{ metric: 'steps', target: 8000 }])).toBeNull()
    expect(leversLine([{ metric: 'bedtime', target: 1380 }])).toBe(`Your lever: bed by ${formatTimeOfDay(1380)}`)
    expect(leversLine([{ metric: 'wake_time', target: 420 }])).toBe(`Your lever: up by ${formatTimeOfDay(420)}`)
    expect(leversLine([{ metric: 'wake_time', target: 420 }, { metric: 'bedtime', target: 1380 }])).toBe(
      `Your levers: bed by ${formatTimeOfDay(1380)}, up by ${formatTimeOfDay(420)}`,
    )
  })
})
