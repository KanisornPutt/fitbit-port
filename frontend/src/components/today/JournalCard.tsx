/* Today's "How did today feel?" card (R2-08). Not logged: the five faces; one
   tap opens the shared CheckIn with that mood already picked. Logged: a read
   summary with Edit. There is no second form: everything else happens in
   <CheckIn>. */

import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { type JournalEntry, fetchJournalRange } from '../../lib/api'
import { formatDay, formatLoggedLine, formatWeekday, localDateKey, parseDateKey } from '../../lib/dates'
import { CheckIn } from '../checkin/CheckIn'
import { MoodFace } from '../checkin/MoodFace'
import { MoodPicker } from '../checkin/MoodPicker'
import { SavedToast } from '../checkin/SavedToast'
import { GlyphIcon } from '../checkin/icons'
import { moodLabel } from '../checkin/logic'
import { btnGhost, btnSmall } from '../checkin/styles'
import { useJournalOptions } from '../checkin/useJournalOptions'
import { FactorPills, TagPills } from '../journal/EntryPills'
import { StatusPill } from '../ui'

export function JournalCard({ today, className }: { today: string; className?: string }) {
  const { options, isLoading: optionsLoading, isError: optionsError } = useJournalOptions()
  const query = useQuery({ queryKey: ['journal', 'range', today, today], queryFn: () => fetchJournalRange(today, today) })
  const [checkIn, setCheckIn] = useState<{ mood?: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const entry: JournalEntry | undefined = query.data?.entries.find((e) => e.date === today)
  const loggedLine = entry ? formatLoggedLine(entry.date, entry.logged_at, entry.updated_at) : null
  const close = useCallback(() => setCheckIn(null), [])
  const dismissToast = useCallback(() => setToast(null), [])
  const saved = useCallback(
    (e: JournalEntry) => setToast(`Saved today · ${moodLabel(options, e.felt_rating)}`),
    [options],
  )

  return (
    <section
      aria-labelledby="j-h"
      className={`fp-transition flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card ${className ?? ''}`}
    >
      <div className="border-b border-border bg-[linear-gradient(180deg,var(--main-tint),var(--surface))] px-[18px] pt-5 pb-3.5 md:px-7 md:pt-[26px] md:pb-[18px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold tracking-[0.09em] text-main-text uppercase">
            Today's entry · <span className="tabular-nums">{formatDay(today)}</span>
          </div>
          {entry && (
            <StatusPill status="good" icon="check">
              Logged today
            </StatusPill>
          )}
        </div>
        <h2 id="j-h" className="mt-1.5 font-heading text-[clamp(1.5rem,1.2rem+1vw,2rem)] leading-tight font-bold">
          How did today feel?
        </h2>
        <p className="mt-1.5 mb-0 text-fg-muted">
          {entry ? 'Tap Edit to change anything you logged.' : 'Pick the closest one to start. Feelings, factors and a note are optional.'}
        </p>
        {loggedLine && <p className="mt-1 mb-0 text-sm text-fg-muted tabular-nums">{loggedLine}</p>}
      </div>

      <div className="flex flex-1 flex-col gap-6 p-[18px] md:p-7">
        {query.isLoading || optionsLoading ? (
          <p className="m-0 text-fg-muted" role="status">
            Loading…
          </p>
        ) : query.isError || optionsError || !options ? (
          <p className="m-0 text-attention-text" role="alert">
            Could not load the journal. Check that the backend is running, then reload.
          </p>
        ) : entry ? (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-3.5">
              <MoodFace level={entry.felt_rating} size={48} />
              <div>
                <b className="block font-heading text-xl leading-tight">{moodLabel(options, entry.felt_rating)}</b>
                <span className="text-sm text-fg-muted">{entry.felt_rating} of 5 overall</span>
              </div>
              <button type="button" onClick={() => setCheckIn({})} className={`${btnGhost} ${btnSmall} ml-auto`}>
                <GlyphIcon name="edit" size={18} />
                Edit
              </button>
            </div>
            <TagPills tags={entry.mood_tags ?? []} options={options} limit={3} />
            <FactorPills factors={entry.factors ?? []} options={options} />
            {entry.note && (
              <p className="m-0 rounded-r-xl border-l-[3px] border-main-text bg-surface-2 px-3.5 py-2.5 leading-relaxed whitespace-pre-wrap">{entry.note}</p>
            )}
          </div>
        ) : (
          <MoodPicker moods={options.moods} value={null} onPick={(mood) => setCheckIn({ mood })} label="How did today feel?" />
        )}
        {options && <WeekStrip today={today} options={options} />}
      </div>

      {checkIn && options && (
        <CheckIn date={today} entry={entry} initialMood={checkIn.mood} onClose={close} onSaved={saved} />
      )}
      <SavedToast message={toast} onDone={dismissToast} />
    </section>
  )
}


/** The last 7 days' moods (today on the right). Sits at the bottom of the card,
 *  so when the card grows to fill its column (wide Today layout) the space
 *  between the check-in and this strip absorbs the difference. */
function WeekStrip({ today, options }: { today: string; options: NonNullable<ReturnType<typeof useJournalOptions>['options']> }) {
  const end = parseDateKey(today)
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(end)
    d.setDate(end.getDate() - (6 - i))
    return localDateKey(d)
  })
  const query = useQuery({ queryKey: ['journal', 'range', days[0], today], queryFn: () => fetchJournalRange(days[0], today) })
  const byDate = new Map((query.data?.entries ?? []).map((e) => [e.date, e]))
  const logged = days.filter((d) => byDate.has(d)).length
  return (
    // flex-1: when the card is stretched to its column (wide Today layout), the
    // day tiles grow to take the spare height instead of leaving a blank band.
    <div className="flex flex-1 flex-col border-t border-border pt-4">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">This week</span>
        <span className="text-sm text-fg-muted tabular-nums">{logged} of 7 days logged</span>
      </div>
      <ol className="m-0 grid flex-1 list-none grid-cols-7 gap-1.5 p-0" aria-label="Moods logged over the last 7 days">
        {days.map((d) => {
          const e = byDate.get(d)
          const isToday = d === today
          return (
            <li
              key={d}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl px-0.5 py-2.5 text-center ${isToday ? 'bg-main-tint' : 'bg-surface-2'}`}
              aria-label={`${formatDay(d)}: ${e ? moodLabel(options, e.felt_rating) : 'not logged'}`}
            >
              <span className={`text-sm ${isToday ? 'font-bold text-fg' : 'text-fg-muted'}`}>{isToday ? 'Today' : formatWeekday(d)}</span>
              {e ? (
                <MoodFace level={e.felt_rating} size={36} />
              ) : (
                <span aria-hidden="true" className="block h-9 w-9 rounded-full border-2 border-dashed border-fg-muted/40" />
              )}
              <span aria-hidden="true" className="hidden text-sm leading-tight text-fg-muted min-[1100px]:block">
                {e ? moodLabel(options, e.felt_rating) : '—'}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
