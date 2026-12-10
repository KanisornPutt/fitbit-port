/* Journal — Field Notes. Masthead, a story from the last 7 days, the weekly
   mood chart, the planner calendar with a face per day, and a read view of the
   selected day. The selected calendar day is the only date source: logging
   or editing opens the shared CheckIn for that day. */

import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { MonthCalendar, monthRange, startOfMonth } from '../components/Calendar'
import { CheckIn } from '../components/checkin/CheckIn'
import { MoodFace } from '../components/checkin/MoodFace'
import { SavedToast } from '../components/checkin/SavedToast'
import { GlyphIcon } from '../components/checkin/icons'
import { moodLabel } from '../components/checkin/logic'
import { btnPrimary } from '../components/checkin/styles'
import { useJournalOptions } from '../components/checkin/useJournalOptions'
import { CalendarLegend } from '../components/journal/CalendarLegend'
import { DayReadView } from '../components/journal/DayReadView'
import { labelForFactor } from '../components/journal/EntryPills'
import { WeekChart } from '../components/journal/WeekChart'
import { type Segment, buildJournalStory } from '../components/journal/story'
import { Card, Masthead, Note, StatusPill, StoryHeadline, StorySkeleton } from '../components/ui'
import { Skeleton } from '../components/Motion'
import { type JournalEntry, fetchJournalRange } from '../lib/api'
import type { CalendarCell } from '../lib/calendarColors'
import { formatDay, formatMonth, localDateKey, parseDateKey } from '../lib/dates'

function render(segs: Segment[]): ReactNode {
  return segs.map((s, i) => (typeof s === 'string' ? s : 'em' in s ? <em key={i}>{s.em}</em> : <b key={i}>{s.b}</b>))
}

function lastNKeys(n: number, todayKey: string): string[] {
  const end = parseDateKey(todayKey)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(end)
    d.setDate(end.getDate() - (n - 1 - i))
    return localDateKey(d)
  })
}

const byDate = (entries: JournalEntry[] | undefined) => Object.fromEntries((entries ?? []).map((e) => [e.date, e])) as Record<string, JournalEntry | undefined>

export function Journal() {
  const [todayKey] = useState(() => localDateKey())
  const [month, setMonth] = useState(() => startOfMonth(parseDateKey(todayKey)))
  const [selectedDate, setSelectedDate] = useState<string>(todayKey)
  const [openFor, setOpenFor] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const { options, isError: optionsError } = useJournalOptions()

  const { start, end } = monthRange(month)
  const monthQuery = useQuery({ queryKey: ['journal', 'range', start, end], queryFn: () => fetchJournalRange(start, end) })
  const weekKeys = useMemo(() => lastNKeys(7, todayKey), [todayKey])
  const weekQuery = useQuery({
    queryKey: ['journal', 'range', weekKeys[0], todayKey],
    queryFn: () => fetchJournalRange(weekKeys[0], todayKey),
  })
  const dayQuery = useQuery({
    queryKey: ['journal', 'range', selectedDate, selectedDate],
    queryFn: () => fetchJournalRange(selectedDate, selectedDate),
  })

  const monthEntries = byDate(monthQuery.data?.entries)
  const weekEntries = byDate(weekQuery.data?.entries)
  const dayEntries = byDate(dayQuery.data?.entries)
  const entryFor = (key: string) => monthEntries[key] ?? weekEntries[key] ?? dayEntries[key]
  const selectedEntry = dayEntries[selectedDate] ?? monthEntries[selectedDate] ?? weekEntries[selectedDate]
  const todayEntry = weekEntries[todayKey]
  const mood = (r: number) => moodLabel(options, r)

  // Labels come from the journal options, so wait for both before showing the story.
  const ready = !!weekQuery.data && (!!options || optionsError)
  const story = weekQuery.data
    ? buildJournalStory(weekEntries, weekKeys, { mood, factor: (id) => labelForFactor(options, id) })
    : null
  const loggedThisWeek = weekKeys.filter((k) => weekEntries[k]).length

  const cellFor = (key: string): CalendarCell => {
    const day = formatDay(key)
    if (key > todayKey) return { color: 'empty', future: true, ariaLabel: `${day}, upcoming` }
    const e = monthEntries[key]
    const isToday = key === todayKey
    return {
      color: 'neutral',
      inProgress: isToday,
      ariaLabel: `${day}${isToday ? ', today' : ''}: ${e ? mood(e.felt_rating) : 'not logged'}`,
    }
  }
  const markFor = (key: string) => {
    const e = monthEntries[key]
    return e ? (
      <MoodFace level={e.felt_rating} size={26} className="!h-[22px] !w-[22px] md:!h-[26px] md:!w-[26px]" />
    ) : (
      <span aria-hidden="true" className="pr-1.5 text-[0.9375rem] leading-[26px] text-fg-muted">
        –
      </span>
    )
  }

  const openCheckIn = (key: string) => {
    setSelectedDate(key)
    setOpenFor(key)
  }
  const closeCheckIn = useCallback(() => setOpenFor(null), [])
  const dismissToast = useCallback(() => setToast(null), [])
  const saved = useCallback(
    (e: JournalEntry) => {
      setSelectedDate(e.date)
      setToast(`Saved ${e.date === todayKey ? 'today' : formatDay(e.date)} · ${moodLabel(options, e.felt_rating)}`)
    },
    [options, todayKey],
  )

  return (
    <div>
      <Masthead
        kicker="Field notes · Journal"
        title={<span className="tabular-nums">{formatMonth(todayKey)}</span>}
        meta={
          <>
            {todayEntry ? (
              <StatusPill status="good" icon="check">
                Today logged
              </StatusPill>
            ) : (
              <StatusPill status="neutral">Today not logged yet</StatusPill>
            )}
            <button type="button" onClick={() => openCheckIn(todayKey)} className={btnPrimary}>
              <GlyphIcon name={todayEntry ? 'edit' : 'plus'} size={18} />
              {todayEntry ? 'Edit today' : 'Log today'}
            </button>
          </>
        }
      />

      {weekQuery.isError ? (
        <p className="py-8 text-attention-text" role="alert">
          Could not load the journal. Check that the backend is running, then reload.
        </p>
      ) : ready && story ? (
        <StoryHeadline id="journal-story" coachPage="journal" headline={render(story.headline)} lede={render(story.lede)} />
      ) : (
        <>
          <p className="sr-only" role="status">
            Loading your notes…
          </p>
          <StorySkeleton />
          <div aria-hidden="true" className="grid gap-6">
            <Skeleton className="h-[300px] rounded-card" />
            <Skeleton className="h-[420px] rounded-card" />
          </div>
        </>
      )}

      {optionsError && (
        <p className="mb-6 text-attention-text" role="alert">
          Could not load the mood vocabulary, so names are shown as numbers and the check-in can't open. Reload once the backend is running.
        </p>
      )}

      {/* The story, week card and calendar land together (no push-down as data arrives). */}
      {(ready || weekQuery.isError) && (
      <>
      <Card as="article" aria-labelledby="week-h">
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <span className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Last 7 days</span>
            <h2 id="week-h" className="font-heading text-[1.375rem] leading-tight font-bold">
              Weekly mood
            </h2>
          </div>
          <span className="text-sm text-fg-muted">{loggedThisWeek} of 7 days logged</span>
        </div>
        <WeekChart weekKeys={weekKeys} entries={weekEntries} options={options} todayKey={todayKey} selectedDate={selectedDate} />
        <div className="mt-3">
          <Note>Each face is that day's overall mood.{todayEntry ? '' : " The shaded column is today, which isn't logged yet."}</Note>
        </div>
      </Card>

      <div className="mt-6 grid items-start gap-4 @[770px]:grid-cols-[minmax(0,640px)_minmax(300px,1fr)] @[770px]:gap-6">
        <Card className="px-1.5 md:!p-6">
          {monthQuery.isError && <p className="mb-2 text-sm text-attention-text">Could not load this month.</p>}
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            cellFor={cellFor}
            markFor={markFor}
            todayBadge
            onDayClick={setSelectedDate}
            selectedDate={selectedDate}
            subtitle="Tap a day to read it"
            legend={<CalendarLegend options={options} />}
            ariaLabel={`${formatMonth(month)} journal`}
            todayKey={todayKey}
          />
        </Card>

        <DayReadView
          date={selectedDate}
          isToday={selectedDate === todayKey}
          entry={selectedEntry}
          options={options}
          loading={dayQuery.isLoading && !selectedEntry && !(monthQuery.isSuccess && selectedDate >= start && selectedDate <= end)}
          onOpen={() => openCheckIn(selectedDate)}
        />
      </div>
      </>
      )}

      {openFor && options && (
        <CheckIn key={openFor} date={openFor} entry={entryFor(openFor)} onClose={closeCheckIn} onSaved={saved} />
      )}
      <SavedToast message={toast} onDone={dismissToast} />
    </div>
  )
}
