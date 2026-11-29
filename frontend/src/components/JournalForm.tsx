import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type JournalEntry, postJournal } from '../lib/api'
import { localDateKey as todayDateString } from '../lib/dates'
import { PLEASANT_MOOD_TAGS, UNPLEASANT_MOOD_TAGS } from '../lib/moodTags'
import { Card, SectionLabel } from './ui'

const TOGGLES: { key: 'caffeine' | 'alcohol' | 'late_meal' | 'stress' | 'gym'; label: string }[] = [
  { key: 'caffeine', label: 'Caffeine' },
  { key: 'alcohol', label: 'Alcohol' },
  { key: 'late_meal', label: 'Late meal' },
  { key: 'stress', label: 'Stress' },
  { key: 'gym', label: 'Gym' },
]

/** `date`/`initialEntry` let the Journal history calendar reuse this same
    form to edit a past day (the backend already upserts by date). Render
    with `key={date}` from the caller when the date can change, so this
    component's internal state resets instead of needing to be synced. */
export function JournalForm({
  date: dateProp,
  initialEntry,
  onSaved,
}: {
  date?: string
  initialEntry?: JournalEntry
  onSaved?: () => void
} = {}) {
  const queryClient = useQueryClient()
  const [date, setDate] = useState(dateProp ?? todayDateString())
  const [toggles, setToggles] = useState({
    caffeine: initialEntry?.caffeine ?? false,
    alcohol: initialEntry?.alcohol ?? false,
    late_meal: initialEntry?.late_meal ?? false,
    stress: initialEntry?.stress ?? false,
    gym: initialEntry?.gym ?? false,
  })
  const [note, setNote] = useState(initialEntry?.note ?? '')
  const [feltRating, setFeltRating] = useState<number | null>(initialEntry?.felt_rating ?? null)
  const [moodTags, setMoodTags] = useState<string[]>(initialEntry?.mood_tags ?? [])

  function toggleMoodTag(tag: string) {
    setMoodTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }

  const mutation = useMutation({
    mutationFn: postJournal,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['journal'] })
      onSaved?.()
    },
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (feltRating === null) return
    mutation.mutate({ date, note, felt_rating: feltRating, mood_tags: moodTags, ...toggles })
  }

  return (
    <Card>
      <SectionLabel>Daily journal</SectionLabel>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block text-sm text-fg">
          Date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="ml-2 rounded-lg border border-border bg-surface-2 px-2 py-1 font-heading text-fg"
          />
        </label>

        <div className="flex flex-wrap gap-3">
          {TOGGLES.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-1 text-sm text-fg">
              <input
                type="checkbox"
                checked={toggles[key]}
                onChange={(e) => setToggles((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="accent-main"
              />
              {label}
            </label>
          ))}
        </div>

        <fieldset>
          <legend className="text-sm text-fg">How did you feel today? (1–5, required)</legend>
          <div className="mt-1 flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setFeltRating(n)}
                aria-pressed={feltRating === n}
                className={`h-8 w-8 rounded-lg border text-sm ${
                  feltRating === n
                    ? 'border-main bg-main text-on-main'
                    : 'border-border text-fg hover:bg-surface-2'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm text-fg">Mood tags (optional)</legend>
          <div className="mt-1 space-y-2">
            <div className="flex flex-wrap gap-2">
              {PLEASANT_MOOD_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleMoodTag(tag)}
                  aria-pressed={moodTags.includes(tag)}
                  className={`rounded-full border px-3 py-1 text-sm capitalize ${
                    moodTags.includes(tag)
                      ? 'border-good bg-good/20 text-good-text'
                      : 'border-border text-fg hover:bg-surface-2'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {UNPLEASANT_MOOD_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleMoodTag(tag)}
                  aria-pressed={moodTags.includes(tag)}
                  className={`rounded-full border px-3 py-1 text-sm capitalize ${
                    moodTags.includes(tag)
                      ? 'border-attention bg-attention/20 text-attention-text'
                      : 'border-border text-fg hover:bg-surface-2'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        </fieldset>

        <label className="block text-sm text-fg">
          Note
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 block w-full rounded-lg border border-border bg-surface-2 p-2 text-fg"
            rows={2}
          />
        </label>

        <button
          type="submit"
          disabled={feltRating === null || mutation.isPending}
          className="min-h-11 rounded-full bg-main-text px-5 py-2 text-sm font-semibold text-on-main disabled:cursor-not-allowed disabled:bg-track disabled:text-fg-muted"
        >
          {mutation.isPending ? 'Saving...' : 'Save entry'}
        </button>
        {feltRating === null && <p className="text-sm text-warn-text">Felt rating is required.</p>}
        {mutation.isSuccess && <p className="text-sm text-good-text">Saved.</p>}
        {mutation.isError && <p className="text-sm text-attention-text">Could not save — try again.</p>}
      </form>
    </Card>
  )
}
