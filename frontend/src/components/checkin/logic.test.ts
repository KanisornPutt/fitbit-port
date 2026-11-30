import { describe, expect, it } from 'vitest'
import { buildPayload, defaultOpen, draftFromEntry, groupOrder, isStepDone, notePrompt, unlockedSteps } from './logic'
import { TEST_OPTIONS, entry } from './testUtils'

const draft = (over: Partial<ReturnType<typeof draftFromEntry>> = {}) => ({ ...draftFromEntry(null), ...over })

describe('mood -> tag group ordering (R2-03)', () => {
  it('puts unpleasant first for the two unpleasant levels, pleasant first otherwise', () => {
    expect(groupOrder(1)).toEqual(['unpleasant', 'pleasant'])
    expect(groupOrder(2)).toEqual(['unpleasant', 'pleasant'])
    expect(groupOrder(3)).toEqual(['pleasant', 'unpleasant'])
    expect(groupOrder(4)).toEqual(['pleasant', 'unpleasant'])
    expect(groupOrder(5)).toEqual(['pleasant', 'unpleasant'])
  })

  it('collapses the opposite group only at the extremes', () => {
    expect(defaultOpen(1)).toEqual({ pleasant: false, unpleasant: true })
    expect(defaultOpen(2)).toEqual({ pleasant: true, unpleasant: true })
    expect(defaultOpen(3)).toEqual({ pleasant: true, unpleasant: true })
    expect(defaultOpen(4)).toEqual({ pleasant: true, unpleasant: true })
    expect(defaultOpen(5)).toEqual({ pleasant: true, unpleasant: false })
  })
})

describe('placeholder prompt (R2-06)', () => {
  const p = (rating: number | null, tags: string[], factors: string[]) => notePrompt({ rating, tags, factors }, TEST_OPTIONS)

  it('falls back when nothing is chosen', () => {
    expect(p(3, [], [])).toBe('Anything worth remembering about today?')
  })
  it('asks the spec example for stressed + Work', () => {
    expect(p(2, ['stressed'], ['work'])).toBe('What made work stressful?')
  })
  it('uses tag-specific and factor-specific wording', () => {
    expect(p(2, ['anxious'], ['money'])).toBe("What's worrying you about money?")
    expect(p(4, ['grateful'], ['family'])).toBe('What are you grateful for about family?')
    expect(p(4, ['calm'], ['friends'])).toBe('What went well with time with friends?')
  })
  it('works with only a tag or only a factor', () => {
    expect(p(2, ['sad'], [])).toBe("What's behind feeling sad?")
    expect(p(4, ['happy'], [])).toBe('What made today feel happy?')
    expect(p(3, [], ['weather'])).toBe('What stood out about the weather?')
  })
  it('lets the mood decide which tag leads when feelings are mixed', () => {
    expect(p(2, ['calm', 'tired'], ['work'])).toBe('What made work draining?')
    expect(p(4, ['calm', 'tired'], ['work'])).toBe('What went well with work?')
  })
})

describe('done state and locking (R2-01)', () => {
  it('step 1 is done once a mood is picked; later steps need a value or a skip', () => {
    expect(isStepDone(1, draft(), [])).toBe(false)
    expect(isStepDone(1, draft({ rating: 3 }), [])).toBe(true)
    expect(isStepDone(2, draft({ rating: 3 }), [])).toBe(false)
    expect(isStepDone(2, draft({ rating: 3 }), [2])).toBe(true)
    expect(isStepDone(2, draft({ rating: 3, tags: ['calm'] }), [])).toBe(true)
  })
  it('counts habits toward Factors, and a blank note as not done', () => {
    expect(isStepDone(3, draft({ habits: ['gym'] }), [])).toBe(true)
    expect(isStepDone(4, draft({ note: '   ' }), [])).toBe(false)
    expect(isStepDone(4, draft({ note: 'ok' }), [])).toBe(true)
  })
  it('keeps steps 2-4 locked until a mood exists, then opens one at a time', () => {
    expect(unlockedSteps(draft(), [])).toBe(1)
    expect(unlockedSteps(draft({ rating: 3 }), [])).toBe(2)
    expect(unlockedSteps(draft({ rating: 3, tags: ['calm'] }), [])).toBe(3)
    expect(unlockedSteps(draft({ rating: 3 }), [2, 3])).toBe(4)
  })
  it('never re-locks a step the user already reached', () => {
    expect(unlockedSteps(draft({ rating: 3 }), [], 3)).toBe(3)
  })
})

describe('save payload', () => {
  it('always carries both arrays, in vocabulary order, and all five habits', () => {
    const empty = buildPayload('2026-11-30', draft({ rating: 3 }), TEST_OPTIONS)
    expect(empty.mood_tags).toEqual([])
    expect(empty.factors).toEqual([])
    expect(empty).toMatchObject({ caffeine: false, alcohol: false, late_meal: false, stress: false, gym: false })

    const full = buildPayload('2026-11-30', draft({ rating: 4, tags: ['tired', 'calm'], factors: ['work', 'health'], habits: ['gym'], note: ' hi ' }), TEST_OPTIONS)
    expect(full).toMatchObject({ date: '2026-11-30', felt_rating: 4, mood_tags: ['calm', 'tired'], factors: ['health', 'work'], gym: true, note: 'hi' })
  })
  it('refuses to build without a mood', () => {
    expect(() => buildPayload('2026-11-30', draft(), TEST_OPTIONS)).toThrow()
  })
  it('round-trips an existing entry', () => {
    const d = draftFromEntry(entry({ date: '2026-11-29', mood_tags: ['calm'], factors: ['work'], gym: true, note: 'x' }))
    expect(d).toMatchObject({ rating: 4, tags: ['calm'], factors: ['work'], habits: ['gym'], note: 'x' })
  })
})
