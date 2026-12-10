/* Read view of one day (R2-07): what was logged, with Edit; empty days offer
   "Log this day". Never a form: the check-in opens in its own dialog. */

import type { JournalEntry, JournalOptions } from '../../lib/api'
import { formatDay, formatLoggedLine } from '../../lib/dates'
import { MoodFace } from '../checkin/MoodFace'
import { GlyphIcon } from '../checkin/icons'
import { moodLabel } from '../checkin/logic'
import { btnPrimary } from '../checkin/styles'
import { Crossfade, Skeleton } from '../Motion'
import { Card } from '../ui'
import { FactorPills, Pill, TagPills, habitsOf, labelForHabit } from './EntryPills'

const sectionHead = 'mb-2 font-sans text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase'

export function DayReadView({
  date,
  isToday,
  isFuture = false,
  entry,
  options,
  loading,
  onOpen,
  openRef,
}: {
  date: string
  isToday: boolean
  isFuture?: boolean
  entry: JournalEntry | undefined
  options: JournalOptions | null
  loading?: boolean
  onOpen: () => void
  openRef?: React.Ref<HTMLButtonElement>
}) {
  const loggedLine = entry && !loading ? formatLoggedLine(entry.date, entry.logged_at, entry.updated_at) : null
  return (
    <Card as="article" aria-live="polite" aria-label={`Journal for ${formatDay(date)}`}>
      <Crossfade k={date}>
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-3">
        <span className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{isToday ? 'Today' : 'Selected day'}</span>
        {isToday && <span className="inline-flex items-center rounded-full bg-ink-tint px-2.5 py-[3px] text-sm font-semibold text-ink-text">Today</span>}
      </div>
      <h2 className="font-heading text-2xl leading-tight font-bold tabular-nums">{formatDay(date)}</h2>
      {loggedLine && <p className="mt-1 mb-0 text-sm text-fg-muted tabular-nums">{loggedLine}</p>}

      {loading ? (
        <div className="mt-3 grid gap-3">
          <p className="sr-only" role="status">
            Loading…
          </p>
          <Skeleton className="h-[76px] w-full" />
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      ) : !entry ? (
        <div className="mt-3 grid justify-items-start gap-3">
          <p className="m-0 text-fg-muted">
            {isToday ? 'Nothing logged yet today. It takes about 30 seconds, and only the mood is required.' : 'Nothing was logged for this day.'}
          </p>
          {!isFuture && (
            <button type="button" ref={openRef} onClick={onOpen} className={btnPrimary}>
              <GlyphIcon name="plus" size={18} />
              {isToday ? 'Log today' : 'Log this day'}
            </button>
          )}
        </div>
      ) : (
        <div className="mt-3.5 grid gap-[18px]">
          <div className="flex items-center gap-3.5 rounded-[14px] bg-surface-2 px-3.5 py-3">
            <MoodFace level={entry.felt_rating} size={52} />
            <div>
              <b className="block font-heading text-xl leading-tight">{moodLabel(options, entry.felt_rating)}</b>
              <span className="text-sm text-fg-muted">{entry.felt_rating} of 5 overall</span>
            </div>
          </div>
          {!!entry.mood_tags?.length && (
            <div>
              <h3 className={sectionHead}>Feelings</h3>
              <TagPills tags={entry.mood_tags} options={options} />
            </div>
          )}
          {!!entry.factors?.length && (
            <div>
              <h3 className={sectionHead}>Factors</h3>
              <FactorPills factors={entry.factors} options={options} />
            </div>
          )}
          {habitsOf(entry).length > 0 && (
            <div>
              <h3 className={sectionHead}>Today I had</h3>
              <div className="flex flex-wrap gap-2">
                {habitsOf(entry).map((h) => (
                  <Pill key={h} icon={h}>
                    {labelForHabit(options, h)}
                  </Pill>
                ))}
              </div>
            </div>
          )}
          {entry.note && (
            <div>
              <h3 className={sectionHead}>Note</h3>
              <p className="m-0 rounded-r-xl border-l-[3px] border-main-text bg-surface-2 px-3.5 py-2.5 leading-relaxed whitespace-pre-wrap">{entry.note}</p>
            </div>
          )}
          <div className="mt-1">
            <button type="button" ref={openRef} onClick={onOpen} className={btnPrimary}>
              <GlyphIcon name="edit" size={18} />
              Edit
            </button>
          </div>
        </div>
      )}
      </Crossfade>
    </Card>
  )
}
