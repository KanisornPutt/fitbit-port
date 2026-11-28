import { describe, expect, it } from 'vitest'
import {
  activityColorForSteps,
  activityIntensityForSteps,
  activityLabelForSteps,
  journalColorForRating,
  journalLabelForRating,
  sleepColorForDuration,
  sleepLabelForDuration,
} from './calendarColors'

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

describe('journalLabelForRating', () => {
  it('is null with no entry', () => {
    expect(journalLabelForRating(null)).toBeNull()
    expect(journalLabelForRating(undefined)).toBeNull()
  })

  it('is the raw rating', () => {
    expect(journalLabelForRating(4)).toBe('4')
  })
})

describe('sleepLabelForDuration', () => {
  const goal = 480

  it('is null with no session', () => {
    expect(sleepLabelForDuration(null, goal)).toBeNull()
  })

  it('formats a positive delta with a sign', () => {
    expect(sleepLabelForDuration(510, goal)).toBe('+30m')
  })

  it('formats a negative delta in hours and minutes', () => {
    expect(sleepLabelForDuration(408, goal)).toBe('-1h 12m')
  })

  it('formats exactly at goal as +0m', () => {
    expect(sleepLabelForDuration(480, goal)).toBe('+0m')
  })
})

describe('activityIntensityForSteps', () => {
  const goal = 10000

  it('is full intensity with no goal set', () => {
    expect(activityIntensityForSteps(12000, null)).toBe(1)
    expect(activityIntensityForSteps(12000, undefined)).toBe(1)
  })

  it('is full intensity with no data', () => {
    expect(activityIntensityForSteps(null, goal)).toBe(1)
  })

  it('is mild within 10% of goal', () => {
    expect(activityIntensityForSteps(10500, goal)).toBe(0.4)
    expect(activityIntensityForSteps(9500, goal)).toBe(0.4)
  })

  it('is medium between 10% and 30% away from goal', () => {
    expect(activityIntensityForSteps(11500, goal)).toBe(0.7)
    expect(activityIntensityForSteps(8500, goal)).toBe(0.7)
  })

  it('is full intensity 30% or more away from goal', () => {
    expect(activityIntensityForSteps(13500, goal)).toBe(1)
    expect(activityIntensityForSteps(6000, goal)).toBe(1)
  })
})

describe('activityLabelForSteps', () => {
  const goal = 10000

  it('is null with no data', () => {
    expect(activityLabelForSteps(null, goal)).toBeNull()
  })

  it('is the raw step count with no goal set', () => {
    expect(activityLabelForSteps(12000, null)).toBe('12000')
  })

  it('formats a positive delta over goal, abbreviated in thousands', () => {
    expect(activityLabelForSteps(12300, goal)).toBe('+2.3k')
  })

  it('formats a negative delta under goal below 1000', () => {
    expect(activityLabelForSteps(9800, goal)).toBe('-200')
  })

  it('formats a negative delta under goal at or above 1000', () => {
    expect(activityLabelForSteps(8000, goal)).toBe('-2.0k')
  })
})

describe('today in progress (backlog C3)', () => {
  it('gives today no red/green verdict and labels the raw step count', () => {
    // 1:30 AM: 467 steps vs an 8k goal used to render red "-7.5k".
    expect(activityColorForSteps(467, 8000, true)).toBe('neutral')
    expect(activityLabelForSteps(467, 8000, true)).toBe('467')
    expect(activityIntensityForSteps(467, 8000, true)).toBe(1)
  })

  it('still judges finished days', () => {
    expect(activityColorForSteps(467, 8000)).toBe('red')
    expect(activityLabelForSteps(467, 8000)).toBe('-7.5k')
  })
})
