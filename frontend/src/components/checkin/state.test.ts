import { describe, expect, it } from 'vitest'
import { draftFromEntry } from './logic'
import { initialState, reducer } from './state'
import { entry } from './testUtils'

const fresh = () => initialState(draftFromEntry(null), true)

describe('check-in reducer', () => {
  it('starts with only step 1 open and no error', () => {
    const s = fresh()
    expect(s.reached).toBe(1)
    expect(s.err).toBe(false)
  })

  it('shows an error only after trying to reach a locked step', () => {
    let s = reducer(fresh(), { type: 'jump', step: 3 })
    expect(s.err).toBe(true)
    s = reducer(s, { type: 'mood', value: 3 })
    expect(s.err).toBe(false)
    expect(s.reached).toBe(2)
  })

  it('unlocks one step at a time: tags, then factors, with Skip also advancing', () => {
    let s = reducer(fresh(), { type: 'mood', value: 4 })
    expect(s.reached).toBe(2)
    s = reducer(s, { type: 'advance', from: 2 })
    expect(s.reached).toBe(3)
    expect(s.skipped).toEqual([2])
    s = reducer(s, { type: 'toggle', field: 'habits', id: 'gym' })
    expect(s.reached).toBe(4)
  })

  it('keeps selections and the reached step when going back or deselecting', () => {
    let s = reducer(fresh(), { type: 'mood', value: 4 })
    s = reducer(s, { type: 'toggle', field: 'tags', id: 'calm' })
    expect(s.reached).toBe(3)
    s = reducer(s, { type: 'toggle', field: 'tags', id: 'calm' })
    expect(s.reached).toBe(3)
    s = reducer(s, { type: 'jump', step: 1 })
    expect(s.draft.rating).toBe(4)
    expect(s.err).toBe(false)
  })

  it('resets the groups open state when the mood changes, not when it is re-picked', () => {
    let s = reducer(fresh(), { type: 'mood', value: 1 })
    expect(s.open).toEqual({ pleasant: false, unpleasant: true })
    s = reducer(s, { type: 'group', group: 'pleasant' })
    s = reducer(s, { type: 'mood', value: 1 })
    expect(s.open.pleasant).toBe(true)
    s = reducer(s, { type: 'mood', value: 5 })
    expect(s.open).toEqual({ pleasant: true, unpleasant: false })
  })

  it('opens an existing entry with everything unlocked', () => {
    const s = initialState(draftFromEntry(entry({ date: '2026-11-29', mood_tags: ['calm'] })), false)
    expect(s.reached).toBe(4)
    expect(s.guided).toBe(true)
  })
})
