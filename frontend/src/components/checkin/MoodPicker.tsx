import type { JournalOptions } from '../../lib/api'
import { MOOD_COLOR, MoodFace } from './MoodFace'
import { GlyphIcon } from './icons'

/* Five labelled faces. Wide containers lay them in a row; narrow ones (under
   460px, e.g. a phone) stack them as full-width rows, as in the mockup. */
export function MoodPicker({
  moods,
  value,
  onPick,
  compact = false,
  label = 'Overall mood',
}: {
  moods: JournalOptions['moods']
  value: number | null
  onPick: (value: number) => void
  compact?: boolean
  label?: string
}) {
  return (
    <div className="@container">
      <div
        role="group"
        aria-label={label}
        className="grid grid-cols-5 gap-2.5 @max-[459px]:grid-cols-1 @max-[459px]:gap-2"
      >
        {moods.map((m) => {
          const on = value === m.value
          const color = MOOD_COLOR[m.value]
          return (
            <button
              key={m.value}
              type="button"
              data-autofocus={on || undefined}
              aria-pressed={on}
              aria-label={`${m.label}, ${m.value} of 5`}
              onClick={() => onPick(m.value)}
              className={`relative flex min-h-11 cursor-pointer flex-col items-center gap-1.5 rounded-[14px] px-1 pt-3 pb-2.5 text-center transition-[transform,border-color,background] duration-150 motion-reduce:transition-none hover:-translate-y-px motion-reduce:hover:translate-y-0 @max-[459px]:min-h-14 @max-[459px]:flex-row @max-[459px]:justify-start @max-[459px]:gap-3.5 @max-[459px]:px-3.5 @max-[459px]:py-1.5 @max-[459px]:text-left ${
                on ? 'border-2' : 'border-[1.5px] border-border bg-surface-2 hover:border-rule-strong'
              }`}
              style={on ? { borderColor: color, background: `color-mix(in srgb, ${color} 12%, var(--surface))` } : undefined}
            >
              <MoodFace level={m.value} size={compact ? 36 : 44} className="@max-[459px]:!h-[38px] @max-[459px]:!w-[38px]" />
              <span className={`text-[0.9375rem] leading-tight @max-[459px]:text-base ${compact ? '!text-sm @max-[459px]:!text-base' : ''} ${on ? 'font-bold' : 'font-semibold'}`}>
                {m.label}
              </span>
              {on && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 @max-[459px]:static @max-[459px]:ml-auto"
                  style={{ color }}
                >
                  <GlyphIcon name="tick" size={16} />
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
