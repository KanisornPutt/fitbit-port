import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { postJournal } from '../lib/api'

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10)
}

const TOGGLES: { key: 'caffeine' | 'alcohol' | 'late_meal' | 'stress' | 'gym'; label: string }[] = [
  { key: 'caffeine', label: 'Caffeine' },
  { key: 'alcohol', label: 'Alcohol' },
  { key: 'late_meal', label: 'Late meal' },
  { key: 'stress', label: 'Stress' },
  { key: 'gym', label: 'Gym' },
]

export function JournalForm() {
  const queryClient = useQueryClient()
  const [date, setDate] = useState(todayDateString())
  const [toggles, setToggles] = useState({
    caffeine: false,
    alcohol: false,
    late_meal: false,
    stress: false,
    gym: false,
  })
  const [note, setNote] = useState('')
  const [feltRating, setFeltRating] = useState<number | null>(null)

  const mutation = useMutation({
    mutationFn: postJournal,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['journal'] })
    },
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (feltRating === null) return
    mutation.mutate({ date, note, felt_rating: feltRating, ...toggles })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded border p-4 space-y-3">
      <h3 className="font-medium">Daily journal</h3>
      <label className="block text-sm">
        Date
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="ml-2 border rounded px-1"
        />
      </label>

      <div className="flex gap-3 flex-wrap">
        {TOGGLES.map(({ key, label }) => (
          <label key={key} className="text-sm flex items-center gap-1">
            <input
              type="checkbox"
              checked={toggles[key]}
              onChange={(e) => setToggles((prev) => ({ ...prev, [key]: e.target.checked }))}
            />
            {label}
          </label>
        ))}
      </div>

      <fieldset>
        <legend className="text-sm">
          How did you feel today? (1–5, required)
        </legend>
        <div className="flex gap-2 mt-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setFeltRating(n)}
              aria-pressed={feltRating === n}
              className={`w-8 h-8 rounded border ${feltRating === n ? 'bg-blue-600 text-white' : ''}`}
            >
              {n}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="block text-sm">
        Note
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="block w-full border rounded p-1 mt-1"
          rows={2}
        />
      </label>

      <button
        type="submit"
        disabled={feltRating === null || mutation.isPending}
        className="bg-blue-600 text-white rounded px-3 py-1 disabled:opacity-50"
      >
        {mutation.isPending ? 'Saving...' : 'Save entry'}
      </button>
      {feltRating === null && <p className="text-xs text-amber-600">Felt rating is required.</p>}
      {mutation.isSuccess && <p className="text-xs text-green-700">Saved.</p>}
      {mutation.isError && <p className="text-xs text-red-600">Could not save — try again.</p>}
    </form>
  )
}
