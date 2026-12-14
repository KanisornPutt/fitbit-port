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

/** The 1-7 stepper for days (or nights) a week. Whether a goal is judged on days a week is its kind,
    chosen when it is added (KindChoice), so there is no on/off switch here. */
export function DaysPerWeek({
  value,
  onChange,
  noun,
  legend,
}: {
  value: number
  onChange: (days: number) => void
  /** "nights" for bedtime and wake time, "days" for the rest. */
  noun: 'nights' | 'days'
  legend?: string
}) {
  const days = value
  const set = (n: number) => onChange(Math.max(1, Math.min(7, n)))
  const Noun = noun === 'nights' ? 'Nights' : 'Days'
  return (
    <fieldset className="m-0 grid min-w-0 gap-2.5 border-0 p-0">
      <legend className={LEGEND}>{legend ?? `${Noun} a week`}</legend>
      <div className="flex items-center gap-1" role="group" aria-label={`${Noun} a week`}>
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
    </fieldset>
  )
}

/** A two-way segmented choice of goal kind (radio semantics: one pressed button). A kind that is
    already taken is disabled, with a note under it. */
export function KindChoice({
  legend,
  options,
  value,
  taken,
  onChange,
}: {
  legend: string
  options: { kind: string; label: string }[]
  value: string
  /** Kinds the user already has for this metric. */
  taken: string[]
  onChange: (kind: string) => void
}) {
  const id = useId()
  const allTaken = options.every((o) => taken.includes(o.kind))
  return (
    <fieldset className="m-0 grid min-w-0 gap-2.5 border-0 p-0" aria-describedby={allTaken ? `${id}-all` : undefined}>
      <legend className={LEGEND}>{legend}</legend>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Goal kind">
        {options.map((o) => {
          const isTaken = taken.includes(o.kind)
          const on = o.kind === value
          return (
            <div key={o.kind} className="grid min-w-0 content-start gap-1">
              <button
                type="button"
                aria-pressed={on}
                disabled={isTaken}
                aria-describedby={isTaken && !allTaken ? `${id}-${o.kind}` : undefined}
                onClick={() => onChange(o.kind)}
                className={`min-h-11 rounded-full border px-3 text-[0.9375rem] font-semibold ${
                  on ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface text-fg hover:border-rule-strong'
                } disabled:opacity-50`}
                style={on ? { boxShadow: 'inset 0 0 0 1px var(--main-text)' } : undefined}
              >
                {o.label}
              </button>
              {isTaken && !allTaken && (
                <span id={`${id}-${o.kind}`} className="px-1 text-xs text-fg-muted">
                  You already have one — edit it from its card.
                </span>
              )}
            </div>
          )
        })}
      </div>
      {allTaken && (
        <p id={`${id}-all`} className="m-0 px-1 text-sm text-fg-muted">
          You already have both — edit them from their cards.
        </p>
      )}
    </fieldset>
  )
}
