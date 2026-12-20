/* Today's "How did today feel?" card (R2-08). Not logged: the five faces; one
   tap opens the shared CheckIn with that mood already picked. Logged: a read
   summary with Edit. There is no second form: everything else happens in
   <CheckIn>. The week row picks the day the card shows (today when the page
   opens), so a past day can be read, edited or logged here too. */

import { Entrance } from '../Motion'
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
import { CardTitleLink, StatusPill } from '../ui'

const LONG_WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'long' })

/** The last 7 days, oldest first, ending on `today`. */
function lastSevenDays(today: string): string[] {
  const end = parseDateKey(today)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(end)
    d.setDate(end.getDate() - (6 - i))
    return localDateKey(d)
  })
}

export function JournalCard({ today, className }: { today: string; className?: string }) {
  const { options, isLoading: optionsLoading, isError: optionsError } = useJournalOptions()
  const days = lastSevenDays(today)
  const query = useQuery({ queryKey: ['journal', 'range', days[0], today], queryFn: () => fetchJournalRange(days[0], today) })
  // The day the card shows; a stale pick (the date rolled over) falls back to today.
  const [picked, setPicked] = useState(today)
  const day = days.includes(picked) ? picked : today
  const isToday = day === today
  const [checkIn, setCheckIn] = useState<{ mood?: number } | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const byDate = new Map((query.data?.entries ?? []).map((e) => [e.date, e]))
  const entry: JournalEntry | undefined = byDate.get(day)
  const loggedLine = entry ? formatLoggedLine(entry.date, entry.logged_at, entry.updated_at) : null
  const close = useCallback(() => setCheckIn(null), [])
  const dismissToast = useCallback(() => setToast(null), [])
  const saved = useCallback(
    (e: JournalEntry) => setToast(`Saved ${e.date === today ? 'today' : formatDay(e.date)} · ${moodLabel(options, e.felt_rating)}`),
    [options, today],
  )
  const yesterday = days[5]
  const dayWord = isToday ? 'today' : day === yesterday ? 'yesterday' : LONG_WEEKDAY.format(parseDateKey(day))
  const question = `How did ${dayWord} feel?`

  return (
    <Entrance>
      {(enter) => (
    <section
      aria-labelledby="j-h"
      className={`fp-transition flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card ${enter.className ?? ''} ${className ?? ''}`}
      style={enter.style}
    >
      <div className="border-b border-border bg-[linear-gradient(180deg,var(--main-tint),var(--surface))] px-[18px] pt-5 pb-3.5 md:px-7 md:pt-[26px] md:pb-[18px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold tracking-[0.09em] text-main-text uppercase">
            <CardTitleLink to="/journal" page="Journal" testId="j-title" className="min-h-11">
              {isToday ? "Today's entry" : 'Entry'} · <span className="ml-1 tabular-nums">{formatDay(day)}</span>
            </CardTitleLink>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!isToday && (
              <button
                type="button"
                onClick={() => setPicked(today)}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-main-text underline underline-offset-2"
              >
                Back to today
              </button>
            )}
            {entry && (
              <StatusPill status="good" icon="check">
                {isToday ? 'Logged today' : 'Logged'}
              </StatusPill>
            )}
          </div>
        </div>
        <h2 id="j-h" className="mt-1.5 font-heading text-[clamp(1.5rem,1.2rem+1vw,2rem)] leading-tight font-bold">
          {question}
        </h2>
        <p className="mt-1.5 mb-0 text-fg-muted">
          {entry
            ? 'Tap Edit to change anything you logged.'
            : isToday
              ? 'Pick the closest one to start. Feelings, factors and a note are optional.'
              : 'Not logged yet. Pick the closest one to log this day.'}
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
          <MoodPicker key={day} moods={options.moods} value={null} onPick={(mood) => setCheckIn({ mood })} label={question} />
        )}
        {options && (
          <WeekStrip
            days={days}
            today={today}
            selected={day}
            byDate={byDate}
            options={options}
            onPick={(d) => {
              setCheckIn(null)
              setPicked(d)
            }}
          />
        )}
      </div>

      {checkIn && options && (
        <CheckIn key={day} date={day} entry={entry} initialMood={checkIn.mood} onClose={close} onSaved={saved} />
      )}
      <SavedToast message={toast} onDone={dismissToast} />
    </section>
      )}
    </Entrance>
  )
}


/** The last 7 days' moods (today on the right), at the foot of the card. Each day is a
    button that shows it in the card above. */
function WeekStrip({
  days,
  today,
  selected,
  byDate,
  options,
  onPick,
}: {
  days: string[]
  today: string
  selected: string
  byDate: Map<string, JournalEntry>
  options: NonNullable<ReturnType<typeof useJournalOptions>['options']>
  onPick: (day: string) => void
}) {
  const logged = days.filter((d) => byDate.has(d)).length
  return (
    <div className="border-t border-border pt-4">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">This week</span>
        <span className="text-sm text-fg-muted tabular-nums">{logged} of 7 days logged</span>
      </div>
      {/* Slightly into the card padding on a phone so each day is a 44px tap target. */}
      <ol className="-mx-2.5 my-0 grid list-none grid-cols-7 gap-0 p-0 md:mx-0 md:gap-1" aria-label="Moods logged over the last 7 days">
        {days.map((d) => {
          const e = byDate.get(d)
          const isToday = d === today
          const isSelected = d === selected
          return (
            <li key={d}>
              <button
                type="button"
                onClick={() => onPick(d)}
                aria-pressed={isSelected}
                aria-label={`${formatDay(d)}: ${e ? moodLabel(options, e.felt_rating) : 'not logged'}`}
                className={`flex w-full flex-col items-center gap-1 rounded-xl border-0 py-2 hover:bg-surface-2 ${
                  isSelected ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--main-text)]' : 'bg-transparent'
                }`}
              >
                <span className={`text-sm ${isSelected ? 'font-bold text-fg' : 'text-fg-muted'}`}>{isToday ? 'Today' : formatWeekday(d)}</span>
                {e ? (
                  <MoodFace level={e.felt_rating} size={30} />
                ) : (
                  <span aria-hidden="true" className="block h-[30px] w-[30px] rounded-full border-2 border-dashed border-border" />
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
