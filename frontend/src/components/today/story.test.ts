import { describe, expect, it } from 'vitest'
import { type StoryInput, buildHeadline, buildLede, segmentsText, weakestSubscore } from './story'

const SCALE = { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }
const base: StoryInput = {
  recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: 69, subscores: { hrv: 77.4, resting_heart_rate: 54.6, sleep: 70.9 } },
  night: { nightDate: '2026-11-28', asleepMinutes: 413, isLastNight: false },
  sleepGoalMinutes: 480,
  rhr: { flagged: true, consecutive: 4, z: 2.36 },
  hrv: { flagged: false, consecutive: 0, z: 0.68 },
  stepsToday: 1307,
}

const headline = (i: StoryInput) => segmentsText(buildHeadline(i))
const lede = (i: StoryInput) => segmentsText(buildLede(i))

describe('buildHeadline', () => {
  it('leads with the RHR anomaly and highlights it', () => {
    const segs = buildHeadline(base)
    expect(segmentsText(segs)).toBe(
      'A short night and steady HRV — but your resting heart rate has run high four nights running.',
    )
    expect(segs).toContainEqual({ em: 'resting heart rate has run high four nights running' })
  })

  it('drops "steady HRV" when HRV is far from usual', () => {
    expect(headline({ ...base, hrv: { flagged: false, consecutive: 0, z: -1.5 } })).toMatch(/^A short night — but your/)
  })

  it('calls a night within 30 minutes of the goal full', () => {
    expect(headline({ ...base, night: { ...base.night!, asleepMinutes: 460 } })).toMatch(/^A full night/)
  })

  it('flags low HRV when that is the anomaly', () => {
    expect(
      headline({ ...base, rhr: { flagged: false, consecutive: 0, z: 0.2 }, hrv: { flagged: true, consecutive: 2, z: -2.4 } }),
    ).toBe('A short night — but your heart rate variability has run low two nights running.')
  })

  it('tells the night story when nothing is flagged', () => {
    const calm = { ...base, rhr: { flagged: false, consecutive: 0, z: 0.1 } }
    expect(headline(calm)).toBe('A short night: 6h 53m asleep, 1h 7m under your goal, and your heart is within its usual range.')
    expect(headline({ ...calm, night: { ...base.night!, asleepMinutes: 500 } })).toBe(
      'A full night: 8h 20m asleep, and your heart is within its usual range.',
    )
  })

  it('never says the heart looks fine beside an unread rhythm alert', () => {
    const calm = { ...base, rhr: { flagged: false, consecutive: 0, z: 0.1 }, rhythmAlert: true }
    expect(headline(calm)).toBe('A short night: 6h 53m asleep, 1h 7m under your goal.')
    expect(headline({ ...base, rhythmAlert: true })).toMatch(/^A short night — but your/)
  })

  it('falls back to recovery, then to an honest nothing-synced line', () => {
    const noNight = { ...base, night: null, rhr: null, hrv: null }
    expect(headline(noNight)).toBe('Recovery is 69 of 100 today.')
    expect(headline({ ...noNight, recovery: null })).toMatch(/^Nothing has synced yet/)
  })

  it('never invents a figure when the anomaly has no night to pair with', () => {
    expect(headline({ ...base, night: null })).toBe('Your resting heart rate has run high four nights running.')
  })
})

describe('buildLede', () => {
  it('names the weakest component, the latest night and today’s steps', () => {
    expect(lede(base)).toBe(
      'Recovery is 69 of 100, held back mostly by that heart rate. Your latest synced night, Sat, Nov 28, you slept 6h 53m: −1h 7m against your goal. Today is still unfolding: 1,307 steps so far.',
    )
  })

  it('says "last night" when last night has synced', () => {
    expect(lede({ ...base, night: { ...base.night!, isLastNight: true } })).toContain('Last night you slept 6h 53m')
  })

  it('handles missing pieces with honest fallbacks', () => {
    const text = lede({ ...base, recovery: null, night: null, stepsToday: null })
    expect(text).toBe('No sleep has synced in the past week. Today’s steps haven’t synced yet.')
    expect(text).not.toMatch(/\d/)
  })

  it('omits the "held back" clause when every component is near usual', () => {
    expect(lede({ ...base, recovery: { ...base.recovery!, score: 72, subscores: { hrv: 75, resting_heart_rate: 68, sleep: 70 } } })).toMatch(
      /^Recovery is 72 of 100\. /,
    )
  })
})

describe('weakestSubscore', () => {
  it('returns the lowest component under the scale0027s worse-than-usual line, ignoring missing ones', () => {
    expect(weakestSubscore({ hrv: 77, resting_heart_rate: 55, sleep: 71 }, SCALE)).toBe('resting_heart_rate')
    expect(weakestSubscore({ hrv: null, resting_heart_rate: 62.9, sleep: 50 }, SCALE)).toBe('sleep')
    expect(weakestSubscore({ hrv: 63, resting_heart_rate: 70, sleep: 65 }, SCALE)).toBeNull()
  })
})

describe('isoWeek', () => {
  it('numbers weeks per ISO-8601', async () => {
    const { isoWeek } = await import('./isoWeek')
    expect(isoWeek(new Date(2026, 10, 30))).toBe(49)
    expect(isoWeek(new Date(2026, 10, 29))).toBe(48)
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53)
  })
})
