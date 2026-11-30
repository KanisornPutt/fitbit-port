import { describe, expect, it } from 'vitest'
import { type StoryInput, buildHeadline, buildLede, segmentsText, weakestSubscore } from './story'

const base: StoryInput = {
  recovery: { score: 48, subscores: { hrv: 60.2, resting_heart_rate: 28.6, sleep: 51.3 } },
  night: { nightDate: '2026-11-28', inBedMinutes: 413, isLastNight: false },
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
      'A short night and a steady heart rhythm — but your resting heart rate has run high four nights running.',
    )
    expect(segs).toContainEqual({ em: 'resting heart rate has run high four nights running' })
  })

  it('drops "steady heart rhythm" when HRV is far from usual', () => {
    expect(headline({ ...base, hrv: { flagged: false, consecutive: 0, z: -1.5 } })).toMatch(/^A short night — but your/)
  })

  it('calls a night within 30 minutes of the goal full', () => {
    expect(headline({ ...base, night: { ...base.night!, inBedMinutes: 460 } })).toMatch(/^A full night/)
  })

  it('flags low HRV when that is the anomaly', () => {
    expect(
      headline({ ...base, rhr: { flagged: false, consecutive: 0, z: 0.2 }, hrv: { flagged: true, consecutive: 2, z: -2.4 } }),
    ).toBe('A short night — but your heart rate variability has run low two nights running.')
  })

  it('tells the night story when nothing is flagged', () => {
    const calm = { ...base, rhr: { flagged: false, consecutive: 0, z: 0.1 } }
    expect(headline(calm)).toBe('A short night: 6h 53m in bed, 1h 7m under your goal, and your heart is within its usual range.')
    expect(headline({ ...calm, night: { ...base.night!, inBedMinutes: 500 } })).toBe(
      'A full night: 8h 20m in bed, and your heart is within its usual range.',
    )
  })

  it('falls back to recovery, then to an honest nothing-synced line', () => {
    const noNight = { ...base, night: null, rhr: null, hrv: null }
    expect(headline(noNight)).toBe('Recovery is 48 of 100 today.')
    expect(headline({ ...noNight, recovery: null })).toMatch(/^Nothing has synced yet/)
  })

  it('never invents a figure when the anomaly has no night to pair with', () => {
    expect(headline({ ...base, night: null })).toBe('Your resting heart rate has run high four nights running.')
  })
})

describe('buildLede', () => {
  it('names the weakest component, the latest night and today’s steps', () => {
    expect(lede(base)).toBe(
      'Recovery is 48 of 100, held back mostly by that heart rate. Your latest synced night, Sat, Nov 28, ran 6h 53m in bed: −1h 7m against your goal. Today is still unfolding: 1,307 steps so far.',
    )
  })

  it('says "last night" when last night has synced', () => {
    expect(lede({ ...base, night: { ...base.night!, isLastNight: true } })).toContain('Last night ran 6h 53m in bed')
  })

  it('handles missing pieces with honest fallbacks', () => {
    const text = lede({ ...base, recovery: null, night: null, stepsToday: null })
    expect(text).toBe('No sleep has synced in the past week. Today’s steps haven’t synced yet.')
    expect(text).not.toMatch(/\d/)
  })

  it('omits the "held back" clause when every component is near usual', () => {
    expect(lede({ ...base, recovery: { score: 55, subscores: { hrv: 55, resting_heart_rate: 48, sleep: 52 } } })).toMatch(
      /^Recovery is 55 of 100\. /,
    )
  })
})

describe('weakestSubscore', () => {
  it('returns the lowest component under 40, ignoring missing ones', () => {
    expect(weakestSubscore({ hrv: 60, resting_heart_rate: 29, sleep: 51 })).toBe('resting_heart_rate')
    expect(weakestSubscore({ hrv: null, resting_heart_rate: 45, sleep: 35 })).toBe('sleep')
    expect(weakestSubscore({ hrv: 45, resting_heart_rate: 50, sleep: 41 })).toBeNull()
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
