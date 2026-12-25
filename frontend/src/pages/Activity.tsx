/* Activity — Field Notes style (no mockup page; designed to match Sleep).
   Visual first (backlog item 5): the steps chart, the shaded calendar and the
   icon rows carry the meaning; text only labels them. */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DayDetail } from '../components/activity/DayDetail'
import { StepsChart } from '../components/activity/StepsChart'
import { WorkoutList } from '../components/activity/Workouts'
import { activityHeadline, lastDays, weeklyGoalStatus, workoutDate } from '../components/activity/activityModel'
import { goalKind, referenceGoal } from '../components/goals/goalMeta'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { TrendChart } from '../components/Chart'
import { HeartLoadCard } from '../components/heartload/HeartLoadCard'
import { Icon } from '../components/icons'
import { CountUp, Skeleton } from '../components/Motion'
import { Card, CardHead, EmptyState, Masthead, Metric, ProgressBar, StatusPill, StoryHeadline, StorySkeleton } from '../components/ui'
import { type Workout, fetchGoals, fetchHeartLoad, fetchTrend, fetchWorkoutTrend } from '../lib/api'
import { activityCell } from '../lib/calendarColors'
import { localDateKey } from '../lib/dates'
import { formatDuration } from '../lib/duration'
import { formatNumber } from '../lib/format'
import { makePin, rangeOf } from '../lib/pins'
import { AskAboutThis } from '../components/coach/AskAboutThis'

const fmtN = (n: number) => formatNumber(Math.round(n))

const SHADE_PCT = [8, 15, 24, 34, 44]

function toMap(points: { date: string; value: number }[] | undefined): Record<string, number> {
  return Object.fromEntries((points ?? []).map((p) => [p.date, p.value]))
}

function Segmented({ value, onChange }: { value: 7 | 28; onChange: (v: 7 | 28) => void }) {
  return (
    <div role="group" aria-label="Range" className="inline-grid grid-cols-2 gap-0.5 rounded-full border border-border bg-surface-2 p-[3px]">
      {([7, 28] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-11 rounded-full px-4 text-[0.9375rem] font-semibold ${value === v ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'}`}
        >
          {v === 7 ? 'Week' : 'Month'}
        </button>
      ))}
    </div>
  )
}

export function Activity() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [picked, setPicked] = useState<string | null>(null)
  const [range, setRange] = useState<7 | 28>(7)

  const steps = useQuery({ queryKey: ['trend', 'steps', 365], queryFn: () => fetchTrend('steps', 365) })
  const azm = useQuery({ queryKey: ['trend', 'active_zone_minutes_total', 365], queryFn: () => fetchTrend('active_zone_minutes_total', 365) })
  const workouts = useQuery({ queryKey: ['workouts', 365], queryFn: () => fetchWorkoutTrend(365) })
  const goals = useQuery({ queryKey: ['goals'], queryFn: fetchGoals })
  const heartLoad = useQuery({ queryKey: ['heart-load', 8], queryFn: () => fetchHeartLoad(8) })

  // The story and the top cards read steps, AZM, the goals and heart load: land once all four are in
  // (or failed), so the headline doesn't rewrite itself and push the cards (Release 0.10).
  const ready = [steps, azm, goals, heartLoad].every((q) => q.isFetched)
  // The slowest read, and the headline doesn't need it: ask once the page is up, so it doesn't hold the others back.
  const sedentary = useQuery({ queryKey: ['trend', 'sedentary_minutes', 365], queryFn: () => fetchTrend('sedentary_minutes', 365), enabled: ready })
  const isLoading = !ready
  const isError = steps.isError

  const todayKey = localDateKey()
  const stepsByDate = toMap(steps.data?.points)
  const azmByDate = toMap(azm.data?.points)
  const sedByDate = toMap(sedentary.data?.points)
  // D-G15: one goal line per chart, from the reference goal (every day first, else days a week).
  const goal = referenceGoal(goals.data?.goals ?? [], 'steps')?.target ?? null
  // Active-zone-minutes goal (R2-17): the weekly total's pace line; with only a days-a-week goal,
  // its daily target is the line; none set means a neutral chart.
  const azmGoal = referenceGoal(goals.data?.goals ?? [], 'active_zone_minutes')
  const azmDaily = azmGoal && goalKind(azmGoal) === 'days_a_week' ? azmGoal.target : null
  const azmTarget = azmGoal && azmDaily === null ? azmGoal.target : null
  const azmWeek = azmTarget !== null ? weeklyGoalStatus(azmByDate, azmTarget) : null

  const workoutsByDate: Record<string, Workout[]> = {}
  for (const w of workouts.data?.workouts ?? []) (workoutsByDate[workoutDate(w)] ??= []).push(w)
  for (const list of Object.values(workoutsByDate)) list.sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))

  const chartPoints = lastDays(stepsByDate, range)
  const pastWeek = lastDays(stepsByDate, 8).slice(0, 7) // the 7 finished days before today
  const headline = activityHeadline(pastWeek, goal)
  const weekWorkouts = pastWeek.reduce((n, p) => n + (workoutsByDate[p.date]?.length ?? 0), 0)
  const today = stepsByDate[todayKey]
  const latestWithSteps = Object.keys(stepsByDate).filter((d) => d <= todayKey).sort().pop()
  const selected = picked ?? latestWithSteps ?? todayKey

  const azm28 = lastDays(azmByDate, 28).filter((p) => p.date !== todayKey)
  const sed28 = lastDays(sedByDate, 28).filter((p) => p.date !== todayKey)
  const sedValues = sed28.map((p) => p.value).filter((v): v is number => v !== null)
  const sedLo = sedValues.length ? Math.floor(Math.min(...sedValues) / 120) * 120 : 0
  const sedHi = sedValues.length ? Math.ceil(Math.max(...sedValues) / 120) * 120 : 720
  const sedTicks = Array.from({ length: (sedHi - sedLo) / 120 + 1 }, (_, i) => sedLo + i * 120)

  return (
    <div>
      <Masthead
        kicker="Field notes · Activity"
        title={month.toLocaleDateString('en-US', { month: 'long' })}
        meta={
          <>
            {goal !== null ? (
              <span>
                Goal <b className="font-heading text-fg tabular-nums">{formatNumber(goal)}</b> steps a day
              </span>
            ) : (
              <span>No steps goal set</span>
            )}
            {today !== undefined && (
              <StatusPill status="info">
                Today · <span className="tabular-nums">{formatNumber(today)}</span> so far
              </StatusPill>
            )}
          </>
        }
      />

      {isLoading && (
        <div className="grid gap-6">
          <p className="sr-only" role="status">
            Loading activity…
          </p>
          <StorySkeleton />
          <Skeleton className="h-80" />
          <div className="grid gap-6 @[512px]:grid-cols-2">
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
          </div>
        </div>
      )}
      {isError && (
        <div className="mt-6">
          <EmptyState title="Couldn't load activity" icon="alert">
            The local server didn't answer. Check that the backend is running, then refresh.
          </EmptyState>
        </div>
      )}

      {ready && steps.data && (
        <>
          <StoryHeadline
            id="activity-story"
            coachPage="activity"
            headline={
              <>
                {headline.lead}
                <em>{headline.em}</em>
                {headline.tail}
              </>
            }
            lede={
              <>
                <b className="tabular-nums">{formatNumber(azm.data?.avg_7d)}</b> active zone minutes a day,{' '}
                <b className="tabular-nums">{weekWorkouts}</b> {weekWorkouts === 1 ? 'workout' : 'workouts'}, and about{' '}
                <b className="tabular-nums">{sedentary.data?.avg_7d != null ? formatDuration(sedentary.data.avg_7d) : '—'}</b> of sitting a day.
              </>
            }
          />

          <Card as="article" id="steps" aria-labelledby="steps-h">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="steps-h" className="font-heading text-[1.375rem] leading-tight font-bold">
                  Steps, {range === 7 ? 'the past week' : 'the past four weeks'}
                </h2>
                <div className="mt-1 text-sm text-fg-muted">
                  7-day average <Metric className="text-base text-fg">
                    <CountUp value={steps.data.avg_7d ?? 0} format={fmtN} />
                  </Metric> · 28-day{' '}
                  <Metric className="text-base text-fg">
                    <CountUp value={steps.data.avg_28d ?? 0} format={fmtN} />
                  </Metric>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <AskAboutThis
                  pin={makePin(
                    `Steps · ${range === 7 ? 'past week' : 'past four weeks'}`,
                    {
                      ...Object.fromEntries(chartPoints.map((p) => [p.date, p.value])),
                      avg_7d: steps.data.avg_7d != null ? Math.round(steps.data.avg_7d) : null,
                      avg_28d: steps.data.avg_28d != null ? Math.round(steps.data.avg_28d) : null,
                      goal,
                    },
                    { metric: 'steps', range: rangeOf(chartPoints.map((p) => p.date)) },
                  )}
                />
                <Segmented value={range} onChange={setRange} />
              </div>
            </div>
            <StepsChart points={chartPoints} goal={goal} todayKey={todayKey} />
          </Card>

          {heartLoad.data?.weeks && <HeartLoadCard weeks={heartLoad.data.weeks} todayKey={heartLoad.data.today || todayKey} className="mt-6" />}

          <div className="mt-6 grid gap-6 @[512px]:grid-cols-2">
            <Card as="article" aria-labelledby="azm-h">
              <CardHead
                id="azm-h"
                title="Active zone minutes"
                ask={makePin(
                  'Active zone minutes · past four weeks',
                  {
                    avg_7d: azm.data?.avg_7d != null ? Math.round(azm.data.avg_7d) : null,
                    avg_28d: azm.data?.avg_28d != null ? Math.round(azm.data.avg_28d) : null,
                    this_week: azmWeek ? azmWeek.total : null,
                    weekly_goal: azmWeek ? azmWeek.target : null,
                  },
                  { metric: 'active_zone_minutes', range: rangeOf(azm28.map((p) => p.date)) },
                )}
                aside={
                  <>
                    7-day avg{' '}
                    <b className="font-heading text-fg tabular-nums">{azm.data?.avg_7d != null ? <CountUp value={azm.data.avg_7d} format={fmtN} /> : formatNumber(azm.data?.avg_7d)}</b>
                  </>
                }
              />
              {azmWeek && (
                <div className="mb-3 grid gap-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-fg-muted">
                    <span>
                      This week{' '}
                      <b className="font-heading text-fg tabular-nums">
                        <CountUp value={azmWeek.total} format={fmtN} />
                      </b> of{' '}
                      <b className="font-heading text-fg tabular-nums">{formatNumber(azmWeek.target)}</b> min
                    </span>
                    {azmWeek.met ? (
                      <StatusPill status="good">Weekly goal met</StatusPill>
                    ) : (
                      <StatusPill status="info">{formatNumber(azmWeek.remaining)} to go · {azmWeek.daysLeft} {azmWeek.daysLeft === 1 ? 'day' : 'days'} left</StatusPill>
                    )}
                  </div>
                  <ProgressBar progress={azmWeek.total / azmWeek.target} color="var(--c-steps)" />
                </div>
              )}
              {azm28.some((p) => p.value !== null) ? (
                <TrendChart
                  data={azm28}
                  series={[{ key: 'value', label: 'Active zone minutes', metric: 'main', kind: 'bar' }]}
                  unit="minutes"
                  ariaLabel="Active zone minutes per day, past four weeks"
                  goal={
                    azmWeek
                      ? { value: Math.round(azmWeek.pace), label: `pace ${formatNumber(Math.round(azmWeek.pace))}/day · ${formatNumber(azmWeek.target)}/week` }
                      : azmDaily !== null
                        ? { value: azmDaily, label: `goal ${formatNumber(azmDaily)}/day` }
                        : undefined
                  }
                  baseline={azm.data?.avg_28d != null ? { value: azm.data.avg_28d, label: `28-day avg ${formatNumber(azm.data.avg_28d)}` } : undefined}
                  aspect={2.6}
                  minHeight={130}
                  maxHeight={240}
                />
              ) : (
                <EmptyState title="No active minutes synced yet" />
              )}
              {azmGoal === undefined && (
                <p className="m-0 mt-2 text-sm text-fg-muted">Set a weekly active-minutes goal (150 is the WHO guideline) on the Goals page to see it here.</p>
              )}
            </Card>
            <Card as="article" aria-labelledby="sed-h">
              <CardHead
                id="sed-h"
                title="Sitting time"
                ask={makePin(
                  'Sitting time · past four weeks',
                  {
                    avg_7d: sedentary.data?.avg_7d != null ? formatDuration(sedentary.data.avg_7d) : null,
                    avg_28d: sedentary.data?.avg_28d != null ? formatDuration(sedentary.data.avg_28d) : null,
                  },
                  { metric: 'sedentary_minutes', range: rangeOf(sed28.map((p) => p.date)) },
                )}
                aside={
                  <>
                    7-day avg{' '}
                    <b className="font-heading text-fg tabular-nums">{sedentary.data?.avg_7d != null ? <CountUp value={sedentary.data.avg_7d} format={formatDuration} /> : '—'}</b>
                  </>
                }
              />
              {sedValues.length ? (
                <TrendChart
                  data={sed28}
                  series={[{ key: 'value', label: 'Sitting time', metric: 'mood' }]}
                  unit="hours a day"
                  ariaLabel="Sedentary hours per day, past four weeks"
                  formatValue={formatDuration}
                  formatTick={(v) => `${v / 60}h`}
                  yTicks={sedTicks}
                  aspect={2.6}
                  minHeight={130}
                  maxHeight={240}
                />
              ) : (
                <EmptyState title="No sitting time synced yet" />
              )}
            </Card>
          </div>

          <div className="my-6 grid items-start gap-6 @[770px]:grid-cols-[minmax(0,640px)_minmax(300px,1fr)]">
            <Card as="article" className="px-1.5 md:px-6">
              <MonthCalendar
                month={month}
                onMonthChange={setMonth}
                metric="steps"
                subtitle="Tap a day for details"
                ariaLabel={`${month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} steps calendar`}
                todayKey={todayKey}
                selectedDate={selected}
                onDayClick={setPicked}
                cellFor={(key) => activityCell({ dateKey: key, todayKey, steps: stepsByDate[key], goalSteps: goal })}
                legend={
                  goal !== null ? (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        fewer
                        <span aria-hidden="true" className="inline-flex overflow-hidden rounded-[3px] border border-border">
                          {SHADE_PCT.map((pct) => (
                            <i key={pct} className="inline-block h-3 w-4" style={{ background: `color-mix(in srgb, var(--c-steps) ${pct}%, var(--surface))` }} />
                          ))}
                        </span>
                        more steps
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-good text-on-main">
                          <Icon name="check" size={10} />
                        </span>
                        goal met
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
                  ) : (
                    <span>Set a steps goal on the Goals page to shade days against it.</span>
                  )
                }
              />
            </Card>
            <div className="max-w-[616px] @[770px]:max-w-none">
              <DayDetail
                date={selected}
                todayKey={todayKey}
                steps={stepsByDate[selected]}
                goal={goal}
                activeMinutes={azmByDate[selected]}
                sedentaryMinutes={sedByDate[selected]}
                workouts={workoutsByDate[selected] ?? []}
              />
            </div>
          </div>

          <WorkoutList workouts={workouts.data?.workouts ?? []} />
        </>
      )}
    </div>
  )
}
