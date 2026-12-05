/* Today's "How did today feel?" card (R2-08). Not logged: the five faces; one
   tap opens the shared CheckIn with that mood already picked. Logged: a read
   summary with Edit. There is no second form: everything else happens in
   <CheckIn>. */

import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { type JournalEntry, fetchJournalRange } from '../../lib/api'
import { formatDay, formatLoggedLine } from '../../lib/dates'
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
      className={`fp-transition min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card ${className ?? ''}`}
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

      <div className="p-[18px] md:p-7">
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
          <MoodPicker moods={options.moods} value={null} compact onPick={(mood) => setCheckIn({ mood })} label="How did today feel?" />
        )}
      </div>

      {checkIn && options && (
        <CheckIn date={today} entry={entry} initialMood={checkIn.mood} onClose={close} onSaved={saved} />
      )}
      <SavedToast message={toast} onDone={dismissToast} />
    </section>
  )
}
