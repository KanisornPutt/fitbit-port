/* Month-grid "history calendar" per docs/v.0.1/design-system.md (Apple
   Health "State of Mind"-inspired) — each day cell is a date number, a small
   colored dot, and a short summary label (FR-028a), not a large flat-color
   block. Used by Journal/Sleep/Activity; the color/label/intensity logic
   itself lives in lib/calendarColors.ts, this component just lays out the
   grid and renders whatever it's given. */

import type { DayColor, DayIntensity } from '../lib/calendarColors'

const DOT_FILL: Record<DayColor, string> = {
  green: 'bg-status-green',
  amber: 'bg-status-amber',
  red: 'bg-status-red',
  neutral: 'bg-text-muted',
  empty: 'bg-transparent',
}

const LABEL_COLOR: Record<DayColor, string> = {
  green: 'text-status-green',
  amber: 'text-status-amber',
  red: 'text-status-red',
  neutral: 'text-text-secondary',
  empty: 'text-text-muted',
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
  labelFor,
  intensityFor,
  titleFor,
  onDayClick,
  selectedDate,
}: {
  month: Date
  onMonthChange: (next: Date) => void
  colorFor: (dateKey: string) => DayColor
  /** Short summary label rendered below the dot, e.g. a score or a goal delta. */
  labelFor?: (dateKey: string) => string | null | undefined
  /** How saturated the dot renders; omit for a flat full-intensity dot. */
  intensityFor?: (dateKey: string) => DayIntensity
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
        {cells.map((dateKey, i) => {
          if (dateKey === null) return <div key={`blank-${i}`} />

          const color = colorFor(dateKey)
          const label = labelFor?.(dateKey)
          const intensity = intensityFor?.(dateKey) ?? 1

          return (
            <button
              key={dateKey}
              type="button"
              onClick={() => onDayClick?.(dateKey)}
              title={titleFor?.(dateKey)}
              className={`flex aspect-square flex-col items-center justify-center gap-0.5 rounded-lg border border-border-card text-xs font-mono text-text-primary transition-colors hover:bg-white/5 ${
                dateKey === todayKey ? 'ring-1 ring-accent' : ''
              } ${dateKey === selectedDate ? 'outline outline-2 outline-offset-1 outline-accent' : ''}`}
            >
              <span>{Number(dateKey.slice(-2))}</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${DOT_FILL[color]}`}
                style={color === 'empty' ? undefined : { opacity: intensity }}
              />
              <span className={`text-[10px] leading-none ${LABEL_COLOR[color]}`} style={{ opacity: intensity }}>
                {label ?? ' '}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
