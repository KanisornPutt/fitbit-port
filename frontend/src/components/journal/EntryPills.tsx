import type { JournalEntry, JournalOptions } from '../../lib/api'
import { GlyphIcon } from '../checkin/icons'
import { humanize, tagLabel } from '../checkin/logic'

const base = 'inline-flex items-center gap-1.5 rounded-full px-3 py-[5px] text-[0.9375rem]'

export function Pill({ icon, tone, children }: { icon?: string; tone?: 'pleasant' | 'unpleasant'; children: React.ReactNode }) {
  const look =
    tone === 'pleasant'
      ? 'border-[1.5px] border-transparent bg-main-tint font-semibold text-main-text'
      : tone === 'unpleasant'
        ? 'border-[1.5px] border-transparent bg-ink-tint font-semibold text-ink-text'
        : 'border-[1.5px] border-rule bg-surface font-medium text-fg'
  return (
    <span className={`${base} ${look}`}>
      {icon && <GlyphIcon name={icon} size={16} className={tone ? '' : 'text-fg-muted'} />}
      {children}
    </span>
  )
}

export const labelForFactor = (options: JournalOptions | null, id: string) => options?.factors.find((f) => f.id === id)?.label ?? humanize(id)
export const labelForHabit = (options: JournalOptions | null, id: string) => options?.habits.find((h) => h.id === id)?.label ?? humanize(id)

export function TagPills({ tags, options, limit }: { tags: string[]; options: JournalOptions | null; limit?: number }) {
  if (!tags.length) return null
  const shown = limit ? tags.slice(0, limit) : tags
  const more = tags.length - shown.length
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map((t) => {
        const pleasant = options?.mood_tags.pleasant.includes(t)
        const unpleasant = options?.mood_tags.unpleasant.includes(t)
        return (
          <Pill key={t} tone={pleasant ? 'pleasant' : unpleasant ? 'unpleasant' : undefined} icon={pleasant ? 'sunny' : unpleasant ? 'cloud' : undefined}>
            {tagLabel(t)}
          </Pill>
        )
      })}
      {more > 0 && <Pill>+{more} more</Pill>}
    </div>
  )
}

export function FactorPills({ factors, options }: { factors: string[]; options: JournalOptions | null }) {
  if (!factors.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {factors.map((f) => (
        <Pill key={f} icon={f}>
          {labelForFactor(options, f)}
        </Pill>
      ))}
    </div>
  )
}

export const HABIT_KEYS = ['caffeine', 'alcohol', 'late_meal', 'stress', 'gym'] as const
export const habitsOf = (e: JournalEntry) => HABIT_KEYS.filter((h) => e[h])
