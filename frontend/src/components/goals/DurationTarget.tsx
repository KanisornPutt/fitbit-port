/* Time target as hours + minutes ("7 h 30 min") instead of a raw minutes
   number. The stored value stays in minutes. A weekly goal (active zone
   minutes) can also be entered per day: the switch changes only how it is
   typed, `round(daily x 7)` is what gets stored, and the other unit is shown
   live underneath. */

import { useState } from 'react'
import { dailyToWeekly, formatDuration, formatDurationWords, joinMinutes, splitMinutes, weeklyToDaily } from '../../lib/duration'

const BOX =
  'flex min-h-12 items-center rounded-[14px] border bg-surface-2 px-3 focus-within:border-main-text'
const FIELD = 'w-14 min-w-0 bg-transparent py-2 font-heading text-[1.5rem] font-bold text-fg tabular-nums outline-none'

export function DurationTarget({
  legend,
  minutes,
  onChange,
  weekly = false,
  maxMinutes,
  invalid = false,
  describedBy,
  className = '',
}: {
  legend: string
  /** The stored target in minutes (a weekly total when `weekly`). 0 when empty. */
  minutes: number
  onChange: (storedMinutes: number) => void
  /** True for a weekly goal: offers the per week / per day switch. */
  weekly?: boolean
  /** Largest stored value; caps the hours field. */
  maxMinutes: number
  invalid?: boolean
  describedBy?: string
  className?: string
}) {
  const [perDay, setPerDay] = useState(false)
  const day = weekly && perDay
  const shown = day ? weeklyToDaily(minutes) : minutes
  const { hours, minutes: mins } = splitMinutes(shown)
  const maxShown = day ? Math.floor(maxMinutes / 7) : maxMinutes
  const maxHours = Math.floor(maxShown / 60)

  function set(h: number, m: number) {
    const typed = joinMinutes(Math.min(h, maxHours), Math.min(m, 59))
    onChange(day ? dailyToWeekly(typed) : typed)
  }
  const parse = (v: string) => (v === '' ? 0 : Number(v))
  const boxClass = `${BOX} ${invalid ? 'border-attention-text' : 'border-border'}`

  return (
    <fieldset aria-describedby={describedBy} className={`m-0 grid min-w-0 gap-2.5 border-0 p-0 ${className}`}>
      <legend className="mb-2.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{legend}</legend>
      {weekly && (
        <div role="group" aria-label="Enter the target" className="flex flex-wrap gap-2">
          {[
            { key: false, label: 'Per week' },
            { key: true, label: 'Per day' },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              aria-pressed={perDay === o.key}
              onClick={() => setPerDay(o.key)}
              className={`min-h-11 rounded-full border px-3.5 text-sm font-semibold ${
                perDay === o.key ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface text-fg'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className={boxClass}>
          <input
            type="number"
            inputMode="numeric"
            aria-label="Hours"
            aria-invalid={invalid || undefined}
            min={0}
            max={maxHours}
            step={1}
            value={hours}
            onChange={(e) => set(parse(e.target.value), mins)}
            className={FIELD}
          />
          <span aria-hidden="true" className="pl-1 text-[0.9375rem] font-semibold text-fg-muted">h</span>
        </div>
        <div className={boxClass}>
          <input
            type="number"
            inputMode="numeric"
            aria-label="Minutes"
            aria-invalid={invalid || undefined}
            min={0}
            max={59}
            step={1}
            value={mins}
            onChange={(e) => set(hours, parse(e.target.value))}
            className={FIELD}
          />
          <span aria-hidden="true" className="pl-1 text-[0.9375rem] font-semibold text-fg-muted">min</span>
        </div>
        {weekly && <span className="text-sm text-fg-muted">{day ? 'a day' : 'a week'}</span>}
      </div>
      {weekly && (
        <p aria-live="polite" className="m-0 text-sm text-fg-muted">
          {day ? `= ${formatDuration(minutes)} a week` : `≈ ${formatDurationWords(weeklyToDaily(minutes))} a day`}
        </p>
      )}
    </fieldset>
  )
}
