/* Sleep — Field Notes layout (design/mockups/direction-c #sleep): masthead,
   story headline, stat row, "The past seven nights", the planner calendar
   with a content-sized selected-night panel, then recent sessions. */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { Icon } from '../components/icons'
import { Skeleton } from '../components/Motion'
import { NightByNight } from '../components/sleep/NightByNight'
import { NightDetail } from '../components/sleep/NightDetail'
import { ThroughTheNight } from '../components/sleep/OvernightHrv'
import { HowTheNightWent } from '../components/sleep/HowTheNightWent'
import { BAND_FILL, BAND_LEGEND, BAND_TEXT, bandOf } from '../components/sleep/quality'
import { RecentSessions } from '../components/sleep/RecentSessions'
import { SleepScoreCard } from '../components/sleep/SleepScoreCard'
import { SleepStats } from '../components/sleep/SleepStats'
import { SleepWeekCard } from '../components/sleep/SleepWeekCard'
import { WeekChart } from '../components/sleep/WeekChart'
import { groupNights, latestSyncedNight, nightMinutes, sleepHeadline, sleepLede, windowDates } from '../components/sleep/sleepModel'
import { Card, CardHead, EmptyState, Masthead, StatusPill, StoryHeadline, StorySkeleton } from '../components/ui'
import { fetchSleep } from '../lib/api'
import { sleepCell } from '../lib/calendarColors'
import { formatDay, localDateKey } from '../lib/dates'
import { formatDuration } from '../lib/duration'
import { type SleepCalendarView, readSleepCalendarView, writeSleepCalendarView } from '../lib/calendarView'
import { makePin, rangeOf } from '../lib/pins'

function ViewSwitch({ value, onChange }: { value: SleepCalendarView; onChange: (v: SleepCalendarView) => void }) {
  return (
    <div role="group" aria-label="Calendar shows" className="inline-grid grid-cols-2 gap-0.5 rounded-full border border-border bg-surface-2 p-[3px]">
      {(['hours', 'score'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-11 rounded-full px-4 text-[0.9375rem] font-semibold ${value === v ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'}`}
        >
          {v === 'hours' ? 'Hours' : 'Score'}
        </button>
      ))}
    </div>
  )
}

export function Sleep() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [picked, setPicked] = useState<string | null>(null)
  const [view, setView] = useState(readSleepCalendarView)
  const { data, isLoading, isError } = useQuery({ queryKey: ['sleep', 365], queryFn: () => fetchSleep(365) })

  const todayKey = localDateKey()
  const nights = groupNights(data?.sessions ?? [])
  const latest = latestSyncedNight(nights)
  const goal = data?.goal_minutes_per_night ?? 480
  const dates = windowDates(data?.window_7d)
  const selected = picked ?? latest
  const selectedQuality = selected ? (nights[selected]?.main.quality ?? null) : null
  const monthName = month.toLocaleDateString('en-US', { month: 'long' })

  return (
    <div>
      <Masthead
        kicker="Field notes · Sleep"
        title={monthName}
        meta={
          <>
            <span>
              Goal <b className="font-heading text-fg tabular-nums">{formatDuration(goal)}</b> a night
            </span>
            {latest && (
              <StatusPill status="neutral" icon={null}>
                Latest synced night · <span className="tabular-nums">{formatDay(latest)}</span>
              </StatusPill>
            )}
          </>
        }
      />

      {isLoading && (
        <div className="grid gap-6">
          <p className="sr-only" role="status">
            Loading sleep data…
          </p>
          <StorySkeleton />
          <div className="grid gap-4 @[576px]:grid-cols-2 @[770px]:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-40" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
      )}
      {isError && (
        <div className="mt-6">
          <EmptyState title="Couldn't load sleep data" icon="alert">
            The local server didn't answer. Check that the backend is running, then refresh.
          </EmptyState>
        </div>
      )}

      {data && (
        <>
          <Story data={data} dates={dates} nights={nights} goal={goal} />

          <div className="my-6">
            <SleepScoreCard date={selected} quality={selectedQuality} />
          </div>

          <SleepStats data={data} windowNights={dates.map((d) => nights[d]).filter(Boolean)} />

          <NightByNight dates={dates} nights={nights} selected={selected} onSelect={setPicked} />

          <Card as="article" aria-labelledby="week-h" className="mt-6">
            <CardHead
              id="week-h"
              title="The past seven nights"
              aside="hours of sleep per night, naps stacked on top"
              ask={makePin(
                'Sleep · past seven nights',
                {
                  ...Object.fromEntries(dates.map((d) => [d, nights[d] ? formatDuration(nightMinutes(nights[d].main)) : null])),
                  avg_7d: data.avg_asleep_minutes_7d != null ? formatDuration(data.avg_asleep_minutes_7d) : null,
                  goal: formatDuration(goal),
                  sleep_debt_7d: data.sleep_debt_minutes_7d != null ? formatDuration(data.sleep_debt_minutes_7d) : null,
                },
                { metric: 'sleep', range: rangeOf(dates) },
              )}
            />
            <WeekChart dates={dates} nights={nights} goal={goal} average={data.avg_asleep_minutes_7d} />
            <SleepWeekCard bare dates={dates} nights={nights} selected={selected} onSelect={setPicked} quality7d={data.quality_7d} />
          </Card>

          <div className="my-6 grid items-stretch gap-6 @[770px]:grid-cols-[minmax(0,640px)_minmax(300px,1fr)]">
            <Card as="article" className="h-full px-1.5 md:px-6">
              <MonthCalendar
                month={month}
                onMonthChange={setMonth}
                metric="sleep"
                subtitle="Tap a night for details"
                ariaLabel={`${month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} sleep calendar`}
                todayKey={todayKey}
                selectedDate={selected}
                onDayClick={setPicked}
                controls={
                  <ViewSwitch
                    value={view}
                    onChange={(v) => {
                      setView(v)
                      writeSleepCalendarView(v)
                    }}
                  />
                }
                cellFor={(key) => {
                  const main = nights[key]?.main
                  const cell = sleepCell({
                    dateKey: key,
                    todayKey,
                    minutes: main ? nightMinutes(main) : undefined,
                    napCount: nights[key]?.naps.length ?? 0,
                    goalMinutes: goal,
                    latestSyncedNight: latest,
                  })
                  const score = main?.quality?.score
                  const band = bandOf(score)
                  if (score == null || !band) return cell
                  return {
                    ...cell,
                    ariaLabel: `${cell.ariaLabel}, sleep score ${score}, ${band}`,
                    score: view === 'score' ? { value: score, fill: BAND_FILL[band], text: BAND_TEXT[band] } : undefined,
                  }
                }}
                legend={
                  view === 'score' ? (
                    BAND_LEGEND.map(({ band, range }) => (
                      <span key={band} className="inline-flex items-center gap-1.5">
                        <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: BAND_FILL[band] }} />
                        {band} {range}
                      </span>
                    ))
                  ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <i aria-hidden="true" className="inline-block h-1.5 w-4 rounded-full bg-sleep" />
                      bar = share of {formatDuration(goal)} goal
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-good text-on-main">
                        <Icon name="check" size={10} />
                      </span>
                      goal met
                    </span>
                    <span className="hidden items-center gap-1.5 text-warn-text md:inline-flex">2h+ short</span>
                    <span className="inline-flex items-center gap-1.5">
                      <i aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full border-2 border-sleep-text" />
                      nap that day
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <i
                        aria-hidden="true"
                        className="inline-block h-3 w-4 rounded-sm border border-border"
                        style={{ background: 'repeating-linear-gradient(135deg, var(--surface) 0 3px, var(--main-tint) 3px 5px)' }}
                      />
                      today, in progress
                    </span>
                  </>
                  )
                }
              />
            </Card>
            <div className="flex max-w-[616px] flex-col @[770px]:max-w-none">
              <NightDetail date={selected} night={selected ? nights[selected] : undefined} goal={goal} todayKey={todayKey} latestSynced={latest} />
            </div>
          </div>

          <ThroughTheNight night={selected ? nights[selected] : undefined} />

          <HowTheNightWent date={selected} quality={selectedQuality} />

          <RecentSessions sessions={data.sessions} nights={nights} />
        </>
      )}
    </div>
  )
}

function Story({
  data,
  dates,
  nights,
  goal,
}: {
  data: Parameters<typeof sleepHeadline>[0]
  dates: string[]
  nights: ReturnType<typeof groupNights>
  goal: number
}) {
  const h = sleepHeadline(data)
  return (
    <StoryHeadline
      id="sleep-story"
      coachPage="sleep"
      headline={
        <>
          {h.lead}
          <em>{h.em}</em>
          {h.tail}
        </>
      }
      lede={sleepLede(dates, nights, goal)}
    />
  )
}
