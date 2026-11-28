/* Month-grid "history calendar" per docs/v.0.1/design-system.md (Apple
   Health "State of Mind"-inspired) — each day cell is a small colored
   indicator instead of a row in a flat list. Used by Journal/Sleep/Activity;
   the color logic itself lives in lib/calendarColors.ts, this component just
   lays out the grid and renders whatever color it's given. */

import type { DayColor } from '../lib/calendarColors'

const CELL_FILL: Record<DayColor, string> = {
  green: 'bg-status-green-bg text-status-green border-status-green/50',
  amber: 'bg-status-amber-bg text-status-amber border-status-amber/50',
  red: 'bg-status-red-bg text-status-red border-status-red/50',
  neutral: 'bg-white/5 text-text-secondary border-border-card',
  empty: 'bg-transparent text-text-muted border-border-card',
}

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Inclusive [start, end] date-key range covering the given month. */
export function monthRange(month: Date): { start: string; end: string } {
  const start = new Date(month.getFullYear(), month.getMonth(), 1)
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 0)
  return { start: toDateKey(start), end: toDateKey(end) }
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

export function MonthCalendar({
  month,
  onMonthChange,
  colorFor,
  titleFor,
  onDayClick,
  selectedDate,
}: {
  month: Date
  onMonthChange: (next: Date) => void
  colorFor: (dateKey: string) => DayColor
  titleFor?: (dateKey: string) => string | undefined
  onDayClick?: (dateKey: string) => void
  selectedDate?: string | null
}) {
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const firstDay = new Date(year, monthIndex, 1)
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const leadingBlanks = firstDay.getDay()
  const todayKey = toDateKey(new Date())

  const cells: (string | null)[] = [
    ...Array(leadingBlanks).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => toDateKey(new Date(year, monthIndex, i + 1))),
  ]

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onMonthChange(new Date(year, monthIndex - 1, 1))}
          className="rounded-lg px-2 py-1 text-sm text-text-muted hover:bg-white/5"
          aria-label="Previous month"
        >
          ‹
        </button>
        <div className="text-sm font-semibold text-text-primary">
          {firstDay.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </div>
        <button
          type="button"
          onClick={() => onMonthChange(new Date(year, monthIndex + 1, 1))}
          className="rounded-lg px-2 py-1 text-sm text-text-muted hover:bg-white/5"
          aria-label="Next month"
        >
          ›
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1.5 text-center text-xs text-text-muted">
        {WEEKDAY_LABELS.map((label, i) => (
          <div key={i}>{label}</div>
        ))}
      </div>

      <div className="mt-1.5 grid grid-cols-7 gap-1.5">
        {cells.map((dateKey, i) =>
          dateKey === null ? (
            <div key={`blank-${i}`} />
          ) : (
            <button
              key={dateKey}
              type="button"
              onClick={() => onDayClick?.(dateKey)}
              title={titleFor?.(dateKey)}
              className={`aspect-square rounded-lg border text-xs font-mono transition-colors hover:brightness-125 ${
                CELL_FILL[colorFor(dateKey)]
              } ${dateKey === todayKey ? 'ring-1 ring-accent' : ''} ${
                dateKey === selectedDate ? 'outline outline-2 outline-offset-1 outline-accent' : ''
              }`}
            >
              {Number(dateKey.slice(-2))}
            </button>
          ),
        )}
      </div>
    </div>
  )
}
