/* "This week / Last weeks" switch shared by the weekly goal cards. */

export function WeekTabs({ value, onChange }: { value: 'this' | 'weeks'; onChange: (v: 'this' | 'weeks') => void }) {
  return (
    <div role="group" aria-label="Show this week or the last weeks" className="mb-3 inline-flex gap-1 rounded-full border border-border p-1">
      {(
        [
          ['this', 'This week'],
          ['weeks', 'Last weeks'],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`min-h-11 rounded-full px-4 text-sm font-semibold ${value === id ? 'bg-main-text text-on-main' : 'text-fg hover:bg-surface-2'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** ‹ date range › under the weeks chart: earlier / later week, the last one going back to this week. */
export function WeekNav({
  index,
  count,
  label,
  onPick,
  onThisWeek,
}: {
  index: number
  count: number
  label: string
  onPick: (i: number) => void
  onThisWeek: () => void
}) {
  return (
    <div className="mt-4 mb-1 flex items-center gap-1">
      <button
        type="button"
        aria-label="Earlier week"
        disabled={index === 0}
        onClick={() => onPick(index - 1)}
        className="grid size-11 place-items-center rounded-full text-lg font-bold text-fg hover:bg-surface-2 disabled:opacity-40"
      >
        ‹
      </button>
      <h3 className="m-0 min-w-0 flex-1 text-center text-sm font-semibold text-fg" aria-live="polite">
        {label}
      </h3>
      <button
        type="button"
        aria-label={index === count - 1 ? 'This week' : 'Later week'}
        onClick={() => (index === count - 1 ? onThisWeek() : onPick(index + 1))}
        className="grid size-11 place-items-center rounded-full text-lg font-bold text-fg hover:bg-surface-2"
      >
        ›
      </button>
    </div>
  )
}
