/* Fixed mood-tag preset (FR-011a) — pleasant/unpleasant split, Apple Health
   "State of Mind"-inspired. Mirrors the backend's fixed list
   (app/coach_tools/journal.py's MOOD_TAGS) exactly; the list is fixed, not
   user-extensible, in this version. */

export const PLEASANT_MOOD_TAGS = ['content', 'calm', 'grateful', 'energized', 'happy'] as const

export const UNPLEASANT_MOOD_TAGS = [
  'anxious',
  'stressed',
  'tired',
  'irritable',
  'overwhelmed',
] as const

export const MOOD_TAGS = [...PLEASANT_MOOD_TAGS, ...UNPLEASANT_MOOD_TAGS]

export type MoodTag = (typeof MOOD_TAGS)[number]
