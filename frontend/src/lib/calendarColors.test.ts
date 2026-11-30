import { describe, expect, it } from 'vitest'
import {
  activityCell,
  activityShadeForSteps,
  journalColorForRating,
  journalLabelForRating,
  sleepCell,
  sleepColorForDuration,
  sleepLabelForDuration,
} from './calendarColors'

describe('journalColorForRating', () => {
  it('treats a missing rating as empty, not zero', () => {
    expect(journalColorForRating(null)).toBe('empty')
    expect(journalColorForRating(undefined)).toBe('empty')
  })

  it('maps 1-2 to red, 3 to amber, 4-5 to green', () => {
    expect(journalColorForRating(1)).toBe('red')
    expect(journalColorForRating(2)).toBe('red')
    expect(journalColorForRating(3)).toBe('amber')
    expect(journalColorForRating(4)).toBe('green')
    expect(journalColorForRating(5)).toBe('green')
  })
})

describe('journalLabelForRating', () => {
  it('is null with no entry, else the raw rating', () => {
    expect(journalLabelForRating(null)).toBeNull()
    expect(journalLabelForRating(4)).toBe('4')
  })
})

describe('sleepColorForDuration', () => {
  const goal = 480

  it('is empty with no session', () => {
    expect(sleepColorForDuration(null, goal)).toBe('empty')
    expect(sleepColorForDuration(undefined, goal)).toBe('empty')
  })

  it('is green at or above goal', () => {
    expect(sleepColorForDuration(480, goal)).toBe('green')
    expect(sleepColorForDuration(501, goal)).toBe('green')
  })

  it('stays neutral when a little short (no red for an ordinary night)', () => {
    expect(sleepColorForDuration(479, goal)).toBe('neutral')
    expect(sleepColorForDuration(361, goal)).toBe('neutral')
  })

  it('is amber (warn) 2h or more under goal, never red', () => {
    expect(sleepColorForDuration(360, goal)).toBe('amber')
    expect(sleepColorForDuration(0, goal)).toBe('amber')
  })
})

describe('sleepLabelForDuration', () => {
  const goal = 480

  it('is null with no session', () => {
    expect(sleepLabelForDuration(null, goal)).toBeNull()
  })

  it('signs a met goal', () => {
    expect(sleepLabelForDuration(501, goal)).toBe('+21m')
    expect(sleepLabelForDuration(480, goal)).toBe('+0m')
  })

  it('shows a shortfall in hours and minutes', () => {
    expect(sleepLabelForDuration(408, goal)).toBe('-1h 12m')
  })
})

describe('sleepCell', () => {
  const base = { todayKey: '2026-11-29', goalMinutes: 480, latestSyncedNight: '2026-11-27' }

  it('hatches today as in progress', () => {
    const cell = sleepCell({ ...base, dateKey: '2026-11-29', minutes: undefined })
    expect(cell.inProgress).toBe(true)
    expect(cell.label).toBe('tonight')
  })

  it('marks future days as not tappable', () => {
    expect(sleepCell({ ...base, dateKey: '2026-11-30', minutes: undefined }).future).toBe(true)
  })

  it('says "not synced" after the latest synced night and "no record" before it', () => {
    expect(sleepCell({ ...base, dateKey: '2026-11-28', minutes: undefined }).label).toBe('not synced')
    expect(sleepCell({ ...base, dateKey: '2026-11-10', minutes: undefined }).label).toBe('no record')
  })

  it('gives a bar as share of goal, the delta label and a nap mark', () => {
    const cell = sleepCell({ ...base, dateKey: '2026-11-23', minutes: 335, napCount: 1 })
    expect(cell.fill).toBeCloseTo(335 / 480)
    expect(cell.label).toBe('-2h 25m')
    expect(cell.color).toBe('amber')
    expect(cell.mark).toBe(true)
    expect(cell.ariaLabel).toBe('Mon, Nov 23, 5h 35m, -2h 25m vs goal, plus a nap')
  })

  it('caps the bar at the goal', () => {
    expect(sleepCell({ ...base, dateKey: '2026-11-21', minutes: 636 }).fill).toBe(1)
  })
})

describe('activityShadeForSteps', () => {
  it('grades by share of goal in five steps', () => {
    expect(activityShadeForSteps(3999, 8000)).toBe(1)
    expect(activityShadeForSteps(4000, 8000)).toBe(2)
    expect(activityShadeForSteps(6000, 8000)).toBe(3)
    expect(activityShadeForSteps(8000, 8000)).toBe(4)
    expect(activityShadeForSteps(10000, 8000)).toBe(5)
  })
})

describe('activityCell', () => {
  const base = { todayKey: '2026-11-29', goalSteps: 8000 }

  it('marks a met goal green and shades it', () => {
    const cell = activityCell({ ...base, dateKey: '2026-11-23', steps: 12439 })
    expect(cell.color).toBe('green')
    expect(cell.label).toBe('12k')
    expect(cell.shade).toBe(5)
  })

  it('keeps a short day neutral (never red), shaded lighter', () => {
    const cell = activityCell({ ...base, dateKey: '2026-11-22', steps: 3922 })
    expect(cell.color).toBe('neutral')
    expect(cell.label).toBe('3.9k')
    expect(cell.shade).toBe(1)
  })

  it('gives today no verdict: hatched, with progress so far', () => {
    // 1:30 AM: 467 steps vs an 8k goal used to render red "-7.5k" (backlog C3).
    const cell = activityCell({ ...base, dateKey: '2026-11-29', steps: 467 })
    expect(cell.inProgress).toBe(true)
    expect(cell.color).toBe('neutral')
    expect(cell.label).toBe('467')
    expect(cell.shade).toBeUndefined()
    expect(cell.fill).toBeCloseTo(467 / 8000)
  })

  it('stays neutral and unshaded with no steps goal', () => {
    const cell = activityCell({ ...base, goalSteps: null, dateKey: '2026-11-23', steps: 12439 })
    expect(cell.color).toBe('neutral')
    expect(cell.shade).toBeUndefined()
    expect(cell.label).toBe('12k')
  })

  it('labels missing days and future days', () => {
    expect(activityCell({ ...base, dateKey: '2026-11-20', steps: undefined }).label).toBe('no data')
    expect(activityCell({ ...base, dateKey: '2026-11-30', steps: undefined }).future).toBe(true)
  })
})
