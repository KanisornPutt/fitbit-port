/* Check-in draft state as a reducer, so the locking rules are testable
   without rendering anything. */

import { type Draft, type MoodGroup, type StepNumber, defaultOpen, unlockedSteps } from './logic'

export type CheckInState = {
  draft: Draft
  skipped: number[]
  /** Highest step opened so far (never goes down). */
  reached: StepNumber
  open: Record<MoodGroup, boolean>
  /** Feelings has already been scrolled into view once after the first mood pick. */
  guided: boolean
  /** Shown only after the user tried to go past an empty mood. */
  err: boolean
}

export type CheckInAction =
  | { type: 'mood'; value: number }
  | { type: 'toggle'; field: 'tags' | 'factors' | 'habits'; id: string }
  | { type: 'note'; value: string }
  | { type: 'group'; group: MoodGroup }
  /** "Next" / "Skip" on step `from` (2 or 3): opens the following step. */
  | { type: 'advance'; from: StepNumber }
  /** Tap on a step in the bar. Marks an error when the step is still locked. */
  | { type: 'jump'; step: StepNumber }
  | { type: 'error' }

export function initialState(draft: Draft, isNew: boolean): CheckInState {
  const reached = isNew ? unlockedSteps(draft, []) : 4
  return { draft, skipped: [], reached, open: defaultOpen(draft.rating), guided: !isNew || draft.rating !== null, err: false }
}

function settle(s: CheckInState): CheckInState {
  return { ...s, reached: unlockedSteps(s.draft, s.skipped, s.reached) }
}

export function reducer(state: CheckInState, action: CheckInAction): CheckInState {
  switch (action.type) {
    case 'mood': {
      const changed = state.draft.rating !== action.value
      return settle({
        ...state,
        draft: { ...state.draft, rating: action.value },
        open: changed ? defaultOpen(action.value) : state.open,
        guided: true,
        err: false,
      })
    }
    case 'toggle': {
      const list = state.draft[action.field]
      const next = list.includes(action.id) ? list.filter((x) => x !== action.id) : [...list, action.id]
      return settle({ ...state, draft: { ...state.draft, [action.field]: next } })
    }
    case 'note':
      return settle({ ...state, draft: { ...state.draft, note: action.value } })
    case 'group':
      return { ...state, open: { ...state.open, [action.group]: !state.open[action.group] } }
    case 'advance': {
      const filled = action.from === 2 ? state.draft.tags.length : state.draft.factors.length + state.draft.habits.length
      const skipped = filled || state.skipped.includes(action.from) ? state.skipped : [...state.skipped, action.from]
      const next = settle({ ...state, skipped })
      return { ...next, reached: Math.max(next.reached, action.from + 1) as StepNumber }
    }
    case 'jump':
      return { ...state, err: action.step > state.reached }
    case 'error':
      return { ...state, err: true }
  }
}
