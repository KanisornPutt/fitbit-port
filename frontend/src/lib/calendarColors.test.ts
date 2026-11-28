import { describe, expect, it } from 'vitest'
import { activityColorForSteps, journalColorForRating, sleepColorForDuration } from './calendarColors'

describe('journalColorForRating', () => {
  it('treats a missing rating as empty, not zero', () => {
    expect(journalColorForRating(null)).toBe('empty')
    expect(journalColorForRating(undefined)).toBe('empty')
  })

  it('maps 1-2 to red', () => {
    expect(journalColorForRating(1)).toBe('red')
    expect(journalColorForRating(2)).toBe('red')
  })

  it('maps 3 to amber', () => {
    expect(journalColorForRating(3)).toBe('amber')
  })

  it('maps 4-5 to green', () => {
    expect(journalColorForRating(4)).toBe('green')
    expect(journalColorForRating(5)).toBe('green')
  })
})

describe('sleepColorForDuration', () => {
  const goal = 480

  it('is empty with no session', () => {
    expect(sleepColorForDuration(null, goal)).toBe('empty')
  })

  it('is green at or above goal', () => {
    expect(sleepColorForDuration(480, goal)).toBe('green')
    expect(sleepColorForDuration(500, goal)).toBe('green')
  })

  it('is amber within 60 minutes under goal (inclusive boundary)', () => {
    expect(sleepColorForDuration(479, goal)).toBe('amber')
    expect(sleepColorForDuration(420, goal)).toBe('amber')
  })

  it('is red further than 60 minutes under goal', () => {
    expect(sleepColorForDuration(419, goal)).toBe('red')
    expect(sleepColorForDuration(0, goal)).toBe('red')
  })
})

describe('activityColorForSteps', () => {
  it('is empty with no synced data', () => {
    expect(activityColorForSteps(null, 10000)).toBe('empty')
  })

  it('is neutral when no steps goal is set, even with data', () => {
    expect(activityColorForSteps(12000, null)).toBe('neutral')
    expect(activityColorForSteps(12000, undefined)).toBe('neutral')
  })

  it('is green at or above the goal', () => {
    expect(activityColorForSteps(10000, 10000)).toBe('green')
    expect(activityColorForSteps(10001, 10000)).toBe('green')
  })

  it('is red below the goal', () => {
    expect(activityColorForSteps(9999, 10000)).toBe('red')
  })
})
