import { describe, expect, it } from 'vitest'
import { entry } from '../checkin/testUtils'
import { buildJournalStory } from './story'

const labels = {
  mood: (r: number) => ({ 1: 'Unpleasant', 2: 'Mildly unpleasant', 3: 'Neutral', 4: 'Mildly pleasant', 5: 'Pleasant' })[r] ?? '',
  factor: (id: string) => ({ work: 'Work', sleep: 'Sleep' })[id] ?? id,
}
const week = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']
const text = (segs: unknown[]) => segs.map((s) => (typeof s === 'string' ? s : Object.values(s as object)[0])).join('')

describe('journal story', () => {
  it('invites the first entry when the week is empty', () => {
    const s = buildJournalStory({}, week, labels)
    expect(text(s.headline)).toBe('A blank week. Log today to start the story')
    expect(text(s.lede)).toBe('Nothing logged in the last 7 days.')
  })

  it('names the most common mood and a recurring factor', () => {
    const e = {
      '2026-11-25': entry({ date: '2026-11-25', felt_rating: 4, factors: ['work'] }),
      '2026-11-26': entry({ date: '2026-11-26', felt_rating: 4, factors: ['work', 'sleep'] }),
      '2026-11-27': entry({ date: '2026-11-27', felt_rating: 2, factors: ['work'] }),
    }
    const s = buildJournalStory(e, week, labels)
    expect(text(s.headline)).toBe('Mostly mildly pleasant this week — work came up three times')
    expect(text(s.lede)).toContain('3 of 7 days logged.')
    expect(text(s.lede)).toContain('Brightest day was Wed, Nov 25 (mildly pleasant); the toughest was Fri, Nov 27 (mildly unpleasant).')
    expect(text(s.lede)).toContain("Today isn't logged yet.")
  })

  it('breaks mood ties towards the brighter level and skips a one-off factor', () => {
    const e = {
      '2026-11-29': entry({ date: '2026-11-29', felt_rating: 2, factors: ['sleep'] }),
      '2026-11-30': entry({ date: '2026-11-30', felt_rating: 5 }),
    }
    const s = buildJournalStory(e, week, labels)
    expect(text(s.headline)).toBe('Mostly pleasant this week')
    expect(text(s.lede)).not.toContain("Today isn't logged")
  })
})
