/* The body of a habit goal's card (design option B): a ring of hits out of the nights (days)
   needed this week, the latest night's time (or day's value) large, and a chart of this week,
   Monday to Sunday (RD-02), above a footer line. A time goal (bedtime, wake time) draws the
   clock chart; a daily goal set to "N days a week" keeps its bar chart. "This week / Last
   weeks" tabs browse the last 8 weeks, and a tapped week shows its own nights.
   An every-day bedtime or wake time goal (RD-03) has no weeks: its ring is nights hit out of
   those judged in the last 14, and its chart is those 14 nights. */

import { useState } from 'react'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDay, formatShortDate } from '../../lib/dates'
import { CountUp, Skeleton } from '../Motion'
import { ProgressRing } from '../ui'
import { ClockChart } from './ClockChart'
import { type GoalDay, type GoalFull, type HabitWeek, type TimeNight, isEveryDayTime, isTimeGoal, weeksMetRun } from './goalApi'
import { GoalHistory } from './GoalHistory'
import { type GoalMetric, type HistoryStats, formatGoalValue, formatTimeOfDay, parseClock } from './goalMeta'
import { HabitWeeks } from './HabitWeeks'
import { WeekNav, WeekTabs } from './WeekTabs'

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** A week's days as bar-chart stats; today (still filling up) is marked. */
function dayStats(daily: GoalDay[], todayKey: string): HistoryStats {
  const days = daily.map((d) => ({ date: d.date, value: d.value, met: d.status === 'hit' ? true : d.status === 'miss' ? false : null, today: d.date === todayKey }))
  const judged = days.filter((d) => d.met !== null)
  return { days, judged: judged.length, met: judged.filter((d) => d.met).length, streak: 0 }
}

/** Nights hit in a row, back from the latest judged night; nights without data are skipped (D-G8). */
export function nightStreak(nights: TimeNight[]): number {
  let run = 0
  for (const n of [...nights].reverse()) {
    if (n.status === 'hit') run += 1
    else if (n.status === 'miss') break
  }
  return run
}

export function HabitBody({
  goal,
  meta,
  stats,
  historyLoading,
  todayKey,
  extraLine,
}: {
  goal: GoalFull
  meta: GoalMetric
  /** The daily goal's 14-day history (for its bar chart). */
  stats: HistoryStats | null
  historyLoading?: boolean
  todayKey: string
  /** An extra muted line under the latest figure (the sleep card's time in bed). */
  extraLine?: React.ReactNode
}) {
  const time = isTimeGoal(goal)
  const everyDay = isEveryDayTime(goal)
  const bed = goal.metric === 'bedtime'
  const noun = time ? 'night' : 'day'
  const needed = everyDay ? (goal.judged ?? 0) : (goal.needed ?? 0)
  const hits = goal.hits ?? 0
  const color = METRIC_COLOR[meta.family]
  const weeks = (goal.past_weeks ?? []) as HabitWeek[]
  const [tab, setTab] = useState<'this' | 'weeks'>('this')
  const [picked, setPicked] = useState<number | null>(null)
  const weekIndex = picked ?? weeks.length - 1
  const pastWeek = tab === 'weeks' ? weeks[weekIndex] : undefined
  const fmt = (v: number) => formatGoalValue(meta, v)
  const perWeek = everyDay ? 'every night' : `${needed} ${needed === 1 ? noun : `${noun}s`} a week`

  // Ring: this week, or the week that is open on the Last weeks tab.
  const shownHits = pastWeek ? pastWeek.hits : hits
  const ringMet = pastWeek ? pastWeek.met === true : !!goal.met
  const progress = needed > 0 ? Math.min(1, shownHits / needed) : 0

  // The latest figure: the last night with a time, or the day's value.
  let big: React.ReactNode = '—'
  let caption: string | null = null
  let asleepLine: string | null = null
  if (time) {
    const list = pastWeek ? (pastWeek.nights ?? []) : (goal.recent ?? goal.nights ?? [])
    const latest = [...list].reverse().find((n) => parseClock(n.time) !== null)
    if (latest) {
      const t = parseClock(latest.time) as number
      big = formatTimeOfDay(t)
      caption = `${bed ? 'Settled' : 'Up'} · ${formatDay(latest.date)}`
      const a = bed ? parseClock(latest.asleep_time) : null
      if (a !== null && a !== t) asleepLine = `fell asleep ${formatTimeOfDay(a)}`
    }
  } else if (pastWeek) {
    const latest = [...(pastWeek.daily ?? [])].reverse().find((d) => d.value !== null)
    if (latest) {
      big = fmt(latest.value as number)
      caption = formatDay(latest.date)
    }
  } else if (goal.current !== null && goal.current !== undefined) {
    big = <CountUp value={goal.current} format={fmt} />
    caption = goal.current_date === todayKey ? 'Today so far' : goal.current_date ? formatDay(goal.current_date) : null
  }

  const lastWeek = weeks[weeks.length - 1]
  const run = weeksMetRun(weeks, goal.met)
  const ringLabel = everyDay
    ? `${shownHits} of ${needed} judged nights in the last 14`
    : `${shownHits} of ${needed} ${noun}s ${pastWeek ? `in the week of ${formatShortDate(pastWeek.start)}` : 'this week'}${ringMet ? ', met' : ''}`
  const streak = everyDay ? nightStreak(goal.recent ?? []) : 0

  let chart: React.ReactNode
  if (pastWeek) {
    const name = `the week of ${formatShortDate(pastWeek.start)}`
    chart = time ? (
      <ClockChart nights={pastWeek.nights ?? []} target={goal.target} metric={goal.metric as 'bedtime' | 'wake_time'} todayKey="9999-12-31" label={name[0].toUpperCase() + name.slice(1)} weekdays />
    ) : (
      <GoalHistory stats={dayStats(pastWeek.daily ?? [], '9999-12-31')} target={goal.target} family={meta.family} unit={meta.unit} digits={meta.digits} duration={meta.duration} zeroBased={meta.accumulates} summaryLabel={name[0].toUpperCase() + name.slice(1)} weekdays />
    )
  } else if (everyDay) {
    chart = <ClockChart nights={goal.recent ?? []} target={goal.target} metric={goal.metric as 'bedtime' | 'wake_time'} todayKey={todayKey} label="Last 14 nights" />
  } else if (time && goal.nights) {
    // RD-02: this week, Monday to Sunday, like the weekly total card.
    chart = <ClockChart nights={goal.nights} target={goal.target} metric={goal.metric as 'bedtime' | 'wake_time'} todayKey={todayKey} label="This week" weekdays />
  } else if (goal.daily) {
    chart = <GoalHistory stats={dayStats(goal.daily, todayKey)} target={goal.target} family={meta.family} unit={meta.unit} digits={meta.digits} duration={meta.duration} zeroBased={meta.accumulates} summaryLabel="This week" weekdays todayKey={todayKey} />
  } else if (stats) {
    chart = <GoalHistory stats={stats} target={goal.target} family={meta.family} unit={meta.unit} digits={meta.digits} duration={meta.duration} zeroBased={meta.accumulates} />
  } else if (historyLoading) {
    chart = (
      <>
        <p className="sr-only" role="status">
          Loading the last 14 days…
        </p>
        <Skeleton className="h-24 w-full" />
      </>
    )
  } else {
    chart = <p className="m-0 text-sm text-fg-muted">No history in the last 14 days.</p>
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 @lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @lg:gap-7">
      <div className="flex items-center gap-4">
        <div role="img" aria-label={ringLabel} className="shrink-0">
          <ProgressRing
            progress={progress}
            size={92}
            stroke={9}
            color={color.fill}
            label={
              <span className="text-lg tabular-nums">
                {shownHits}/{needed}
              </span>
            }
          />
        </div>
        <div className="min-w-0">
          <div className="font-heading text-[2rem] leading-tight font-bold tabular-nums">{big}</div>
          {caption && <div className="mt-0.5 text-sm text-fg-muted">{caption}</div>}
          {asleepLine && <div className="text-sm text-fg-muted">{asleepLine}</div>}
          {extraLine}
          <div className="mt-1 text-sm text-fg-muted">
            {time ? (bed ? 'Bed by ' : 'Up by ') : 'target '}
            <b className="font-semibold text-fg">{fmt(goal.target)}</b>
            {!time && !meta.duration && meta.unit ? ` ${meta.unit}` : ''} · {perWeek}
          </div>
        </div>
      </div>

      <div className="min-w-0">
        {weeks.length > 0 && <WeekTabs value={tab} onChange={setTab} />}
        {tab === 'weeks' && weeks.length > 0 && (
          <>
            <HabitWeeks
              weeks={weeks}
              thisWeek={{ start: goal.period_start ?? weeks[weeks.length - 1].end, hits, met: !!goal.met }}
              needed={needed}
              noun={noun}
              family={meta.family}
              selected={weekIndex}
              onSelect={setPicked}
              onThisWeek={() => setTab('this')}
            />
            {pastWeek && <WeekNav index={weekIndex} count={weeks.length} label={`${formatShortDate(pastWeek.start)} – ${formatShortDate(pastWeek.end)}`} onPick={setPicked} onThisWeek={() => setTab('this')} />}
          </>
        )}
        {(tab === 'this' || pastWeek) && <div className={tab === 'weeks' ? 'mt-1' : ''}>{chart}</div>}
        <p className="m-0 mt-2 text-sm text-fg-muted">
          {pastWeek ? (
            <>
              Week of {formatShortDate(pastWeek.start)}: <b className="font-semibold text-fg">{shownHits} of {count(needed, noun)}</b>
              {pastWeek.met === null ? ' · no data' : pastWeek.met ? ' · met' : ' · not met'}
            </>
          ) : everyDay ? (
            <>
              Last 14 nights: met on <b className="font-semibold text-fg">{shownHits} of {count(needed, noun)}</b>
              {streak > 1 && (
                <>
                  {' · '}
                  <b className="font-semibold text-good-text">{streak}-night streak</b>
                </>
              )}
            </>
          ) : tab === 'this' ? (
            <>
              This week:{' '}
              <b className="font-semibold text-fg">
                {hits} of {count(needed, noun)}
                {goal.met ? ', met' : goal.in_progress ? ' so far' : ''}
              </b>
              {lastWeek && (
                <>
                  {' · '}last week {lastWeek.met === null ? 'had no data' : lastWeek.met ? 'met' : 'missed'} ({lastWeek.hits} of {lastWeek.needed})
                </>
              )}
              {run > 0 && (
                <>
                  {' · '}
                  <b className="font-semibold text-good-text">{run}-week streak</b>
                </>
              )}
            </>
          ) : null}
        </p>
      </div>
    </div>
  )
}
