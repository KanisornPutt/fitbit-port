/* Form pieces for habit goals: a clock-time target (the browser's own 12/24-hour time input,
   plus suggestions) and "days a week" (an optional switch for daily goals, then a 1-7 stepper).
   The time is stored as minutes after midnight. */

import { useId } from 'react'
import { formatTimeOfDay, parseClock, toTimeInput } from './goalMeta'

const LEGEND = 'mb-2.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase'

export function TimeTarget({
  legend,
  minutes,
  suggestions,
  onChange,
  invalid = false,
  describedBy,
}: {
  legend: string
  /** Minutes after midnight, or NaN when the field is empty. */
  minutes: number
  suggestions: number[]
  onChange: (minutes: number) => void
  invalid?: boolean
  describedBy?: string
}) {
  const id = useId()
  return (
    <fieldset aria-describedby={describedBy} className="m-0 grid min-w-0 gap-2.5 border-0 p-0">
      <legend className={LEGEND}>{legend}</legend>
      <div
        className={`flex min-h-12 w-fit items-center rounded-[14px] border bg-surface-2 px-3 focus-within:border-main-text ${
          invalid ? 'border-attention-text' : 'border-border'
        }`}
      >
        <input
          id={`${id}-time`}
          type="time"
          step={60}
          aria-label="Time"
          aria-invalid={invalid || undefined}
          value={Number.isNaN(minutes) ? '' : toTimeInput(minutes)}
          onChange={(e) => {
            const m = parseClock(e.target.value)
            onChange(m === null ? NaN : m)
          }}
          className="min-h-11 bg-transparent py-2 font-heading text-[1.5rem] font-bold text-fg tabular-nums outline-none"
        />
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested times">
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={minutes === s}
            onClick={() => onChange(s)}
            className={`min-h-11 rounded-full border px-3.5 text-sm font-semibold tabular-nums ${
              minutes === s ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface text-fg'
            }`}
          >
            {formatTimeOfDay(s)}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** value null = off (daily goals only). `optional` shows the on/off switch; time goals always count nights. */
export function DaysPerWeek({
  value,
  onChange,
  optional,
  noun,
}: {
  value: number | null
  onChange: (days: number | null) => void
  optional: boolean
  /** "nights" for bedtime and wake time, "days" for the rest. */
  noun: 'nights' | 'days'
}) {
  const on = value !== null
  const days = value ?? 5
  const set = (n: number) => onChange(Math.max(1, Math.min(7, n)))
  return (
    <fieldset className="m-0 grid min-w-0 gap-2.5 border-0 p-0">
      <legend className={LEGEND}>{optional ? 'Days a week' : `${noun === 'nights' ? 'Nights' : 'Days'} a week`}</legend>
      {optional && (
        <div className="flex min-h-11 items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-label="Days a week"
            aria-checked={on}
            onClick={() => onChange(on ? null : 5)}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full"
          >
            <span aria-hidden="true" className={`flex h-7 w-12 items-center rounded-full border border-border p-0.5 transition-colors ${on ? 'bg-main' : 'bg-track'}`}>
              <span className={`size-5 rounded-full bg-surface shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
            </span>
          </button>
          <span className="text-[0.9375rem] text-fg">
            {on ? 'Weekly: the week is met when enough days are hit' : 'Off: judged every day'}
          </span>
        </div>
      )}
      {on || !optional ? (
        <div className="flex items-center gap-1" role="group" aria-label={`${noun === 'nights' ? 'Nights' : 'Days'} a week`}>
          <button
            type="button"
            aria-label={`Fewer ${noun}`}
            disabled={days <= 1}
            onClick={() => set(days - 1)}
            className="grid size-11 place-items-center rounded-full border border-border text-lg font-bold text-fg hover:border-rule-strong disabled:opacity-40"
          >
            −
          </button>
          <output aria-live="polite" className="min-w-24 text-center font-heading text-[1.25rem] font-bold text-fg tabular-nums">
            {days} {noun === 'nights' ? (days === 1 ? 'night' : 'nights') : days === 1 ? 'day' : 'days'} a week
          </output>
          <button
            type="button"
            aria-label={`More ${noun}`}
            disabled={days >= 7}
            onClick={() => set(days + 1)}
            className="grid size-11 place-items-center rounded-full border border-border text-lg font-bold text-fg hover:border-rule-strong disabled:opacity-40"
          >
            +
          </button>
        </div>
      ) : null}
    </fieldset>
  )
}
