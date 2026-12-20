import { describe, expect, it } from 'vitest'
import { BANDS, barFraction, findingView, markerText, statusChipText, toGoLine } from './heartLoadModel'
import { belowThree, highWell, spike } from './testFixtures'

describe('statusChipText', () => {
  it('says "Heading for: …" while the week runs and the plain status once it is done', () => {
    expect(statusChipText({ status: 'maintaining', partial: true })).toBe('Heading for: Maintaining')
    expect(statusChipText({ status: 'maintaining', partial: false })).toBe('Maintaining')
    expect(statusChipText({ status: 'too_much', partial: false })).toBe('Too much too fast')
    expect(statusChipText({ status: 'under', partial: true })).toBe('Heading for: Under your usual')
    expect(statusChipText({ status: 'building', partial: false })).toBe('Building fitness')
  })
  it('has no chip without a status', () => {
    expect(statusChipText({ status: null, partial: false })).toBeNull()
  })
})

describe('band bar maths', () => {
  it('covers 0–200% in four bands with edges at 80, 110 and 150', () => {
    expect(BANDS.map((b) => [b.from, b.to, b.status])).toEqual([
      [0, 80, 'under'],
      [80, 110, 'maintaining'],
      [110, 150, 'building'],
      [150, 200, 'too_much'],
    ])
  })
  it('puts the marker at the % and caps values over 200% at the end, marked with ›', () => {
    expect(barFraction(100)).toBe(0.5)
    expect(barFraction(0)).toBe(0)
    expect(barFraction(250)).toBe(1)
    expect(markerText(112.4)).toBe('112%')
    expect(markerText(200)).toBe('200%')
    expect(markerText(236)).toBe('236% ›')
  })
})

describe('toGoLine', () => {
  const base = { partial: true, target: 400, to_go: 120, days_left: 3 }
  it('counts what is left and the days', () => {
    expect(toGoLine(base)).toBe('120 to go to your usual week · 3 days left')
    expect(toGoLine({ ...base, days_left: 1 })).toBe('120 to go to your usual week · 1 day left')
    expect(toGoLine({ ...base, days_left: 0 })).toBe('120 to go to your usual week · last day of the week')
  })
  it('says so once past the usual week, and "Week done" for a finished week', () => {
    expect(toGoLine({ ...base, to_go: 0 })).toBe('Past your usual week already')
    expect(toGoLine({ ...base, partial: false, to_go: null })).toBe('Week done')
  })
  it('has nothing without a target', () => {
    expect(toGoLine({ ...base, target: null })).toBeNull()
  })
})

describe('findingView', () => {
  it('spike: the title, the numbers and the word "risk", never a certainty', () => {
    const v = findingView(spike(168), { partial: true }, 70)
    expect(v.title).toBe('Load spike, recovery dropping')
    expect(v.status).toBe('too_much')
    expect(v.text).toBe(
      "This week's heart load is 168% of your usual, and your recovery was below your normal on 3 of the last 3 days. That combination raises the risk of overdoing it: an easy day or two would help.",
    )
    expect(v.note).toBe('Recovery, last 3 days: 64, 61, 66 (your normal 70)')
    expect(v.text).not.toMatch(/injur/i)
  })
  it('spike for a finished week speaks in the past tense', () => {
    expect(findingView(spike(168), { partial: false }, 70).text).toMatch(/^That week's heart load was 168%/)
  })
  it('high and recovering well', () => {
    const v = findingView(highWell(125), { partial: true }, 70)
    expect(v.title).toBe('Load high, recovering well')
    expect(v.status).toBe('building')
    expect(v.text).toBe("You're at 125% of your usual week and your recovery is holding at or above your normal. That's how fitness builds.")
  })
  it('below your usual for 3 weeks lists the three %', () => {
    const v = findingView(belowThree(), { partial: false }, 70)
    expect(v.title).toBe('Below your usual for 3 weeks')
    expect(v.status).toBe('under')
    expect(v.text).toBe('That week and the 2 before it were all under 80% of your usual heart load (75%, 72%, 70%). Your fitness may start to slip; the target will come down slowly too.')
    expect(v.note).toBe('')
  })
})

