/* Pure rules for the journal check-in (R2-01…R2-06). No React, no copy of the
   vocabulary: ids and labels come from GET /api/journal/options. */

import type { HabitId, JournalEntry, JournalOptions, JournalPayload } from '../../lib/api'

export type MoodGroup = 'pleasant' | 'unpleasant'
export type StepNumber = 1 | 2 | 3 | 4
export const STEP_NAMES = ['Mood', 'Feelings', 'Factors', 'Note'] as const
export const HABIT_IDS: HabitId[] = ['caffeine', 'alcohol', 'late_meal', 'stress', 'gym']
export const NOTE_FALLBACK_PROMPT = 'Anything worth remembering about today?'

/** The draft being edited. Arrays hold ids. */
export type Draft = {
  rating: number | null
  tags: string[]
  factors: string[]
  habits: string[]
  note: string
}

export function draftFromEntry(entry?: JournalEntry | null): Draft {
  return {
    rating: entry?.felt_rating ?? null,
    tags: [...(entry?.mood_tags ?? [])],
    factors: [...(entry?.factors ?? [])],
    habits: HABIT_IDS.filter((h) => entry?.[h]),
    note: entry?.note ?? '',
  }
}

/** "food_drink" -> "Food drink": fallback label when the vocabulary is unavailable. */
export function humanize(id: string): string {
  const spaced = id.replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** Mood tags are lowercase ids; the label is the id capitalised. */
export const tagLabel = humanize

/* ---------- Steps ---------- */

/** A step is done once it has a value, or has been skipped. */
export function isStepDone(step: StepNumber, draft: Draft, skipped: readonly number[]): boolean {
  if (skipped.includes(step)) return step === 1 ? draft.rating !== null : true
  switch (step) {
    case 1:
      return draft.rating !== null
    case 2:
      return draft.tags.length > 0
    case 3:
      return draft.factors.length + draft.habits.length > 0
    case 4:
      return draft.note.trim().length > 0
  }
}

/** Highest step that is open: 1 until a mood is picked; each later step opens
    once the one before it is done or skipped. `reached` keeps what the user
    already opened, so deselecting a tag never re-locks a step. */
export function unlockedSteps(draft: Draft, skipped: readonly number[], reached = 1): StepNumber {
  let n = Math.max(1, reached)
  for (const k of [1, 2, 3] as const) if (isStepDone(k, draft, skipped)) n = Math.max(n, k + 1)
  if (draft.rating === null) n = Math.min(n, 1)
  return Math.min(4, n) as StepNumber
}

/* ---------- Mood -> tag groups (R2-03) ---------- */

/** Unpleasant levels list the unpleasant group first; everything else pleasant first. */
export function groupOrder(rating: number | null): [MoodGroup, MoodGroup] {
  return rating !== null && rating <= 2 ? ['unpleasant', 'pleasant'] : ['pleasant', 'unpleasant']
}

/** Unpleasant (1): pleasant collapsed. Pleasant (5): unpleasant collapsed. Else both open. */
export function defaultOpen(rating: number | null): Record<MoodGroup, boolean> {
  return { pleasant: rating !== 1, unpleasant: rating !== 5 }
}

export function orderMessage(rating: number | null): string {
  switch (rating) {
    case 1:
      return 'Showing unpleasant feelings first, since today was unpleasant.'
    case 2:
      return 'Unpleasant feelings first, pleasant ones right after.'
    case 4:
      return 'Pleasant feelings first, unpleasant ones right after.'
    case 5:
      return 'Showing pleasant feelings first, since today was pleasant.'
    default:
      return 'Neutral day, so both groups are shown equally.'
  }
}

/* ---------- Note prompt (R2-06): placeholder text only, never saved ---------- */

const FACTOR_PHRASE: Record<string, string> = {
  health: 'your health',
  sleep: 'your sleep',
  fitness: 'your workout',
  food_drink: 'food and drink',
  work: 'work',
  money: 'money',
  partner: 'time with your partner',
  family: 'family',
  friends: 'time with friends',
  social_life: 'your social life',
  self_care: 'self-care',
  hobbies: 'your hobbies',
  weather: 'the weather',
  travel: 'travelling',
}

function factorPhrase(id: string): string {
  return FACTOR_PHRASE[id] ?? humanize(id).toLowerCase()
}

/** Builds the note's placeholder from the earlier picks. The first selected
    tag (in the mood's own group order) and the first selected factor (in
    vocabulary order) decide it. */
export function notePrompt(
  draft: Pick<Draft, 'rating' | 'tags' | 'factors'>,
  options: Pick<JournalOptions, 'mood_tags' | 'factors'> | null | undefined,
): string {
  const pleasant = options?.mood_tags.pleasant ?? []
  const unpleasant = options?.mood_tags.unpleasant ?? []
  const ordered = groupOrder(draft.rating)[0] === 'unpleasant' ? [...unpleasant, ...pleasant] : [...pleasant, ...unpleasant]
  const tag = ordered.find((t) => draft.tags.includes(t)) ?? draft.tags[0]
  const factorOrder = options?.factors.map((f) => f.id) ?? draft.factors
  const factor = factorOrder.find((f) => draft.factors.includes(f)) ?? draft.factors[0]
  const about = factor ? factorPhrase(factor) : null

  if (tag && about) {
    switch (tag) {
      case 'stressed':
        return `What made ${about} stressful?`
      case 'overwhelmed':
        return `What felt overwhelming about ${about}?`
      case 'anxious':
      case 'worried':
        return `What's worrying you about ${about}?`
      case 'tired':
      case 'drained':
        return `What made ${about} draining?`
      case 'sad':
      case 'lonely':
        return `What's on your mind about ${about}?`
      case 'irritable':
      case 'frustrated':
        return `What frustrated you about ${about}?`
      case 'restless':
      case 'bored':
        return `What would have made ${about} better?`
      case 'grateful':
        return `What are you grateful for about ${about}?`
      case 'proud':
        return `What are you proud of with ${about}?`
      default:
        return `What went well with ${about}?`
    }
  }
  if (tag) return unpleasant.includes(tag) ? `What's behind feeling ${tag}?` : `What made today feel ${tag}?`
  if (about) return `What stood out about ${about}?`
  return NOTE_FALLBACK_PROMPT
}

/* ---------- Save payload ---------- */

/** Always carries both arrays (contract), in vocabulary order, plus all five habit booleans. */
export function buildPayload(date: string, draft: Draft, options: JournalOptions): JournalPayload {
  if (draft.rating === null) throw new Error('a mood is required')
  const allTags = [...options.mood_tags.pleasant, ...options.mood_tags.unpleasant]
  const habits = Object.fromEntries(HABIT_IDS.map((h) => [h, draft.habits.includes(h)])) as Record<HabitId, boolean>
  return {
    date,
    felt_rating: draft.rating,
    mood_tags: allTags.filter((t) => draft.tags.includes(t)),
    factors: options.factors.map((f) => f.id).filter((f) => draft.factors.includes(f)),
    note: draft.note.trim(),
    ...habits,
  }
}

export function moodLabel(options: JournalOptions | null | undefined, rating: number | null | undefined): string {
  if (rating === null || rating === undefined) return ''
  return options?.moods.find((m) => m.value === rating)?.label ?? `Mood ${rating} of 5`
}
