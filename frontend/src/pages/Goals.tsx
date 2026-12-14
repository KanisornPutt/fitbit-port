import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useRef } from 'react'
import { AddGoal } from '../components/goals/AddGoal'
import { GoalCard } from '../components/goals/GoalCard'
import { GoalIcon } from '../components/goals/GoalIcon'
import { nightStreak } from '../components/goals/HabitBody'
import { historyStats, kindSuffix, leversLine, metaFor, seriesMetric, type HistoryStats } from '../components/goals/goalMeta'
import { Results } from '../components/goals/Results'
import { type GoalFull, type GoalsResponse, type HabitWeek, fetchGoalSeries, fetchGoalsFull, isEveryDayTime, isHabitGoal, isTimeGoal, isTotalWeekly, saveGoalOrder, weeksMetRun } from '../components/goals/goalApi'
import { Skeleton } from '../components/Motion'
import { Card, EmptyState, Masthead, StoryHeadline, StorySkeleton } from '../components/ui'
import { localDateKey } from '../lib/dates'
import { plural } from '../lib/format'

const HISTORY_DAYS = 14

/** A goal's current run: days for a daily goal, weeks met for a habit goal (N nights or days a week). */
function runOf(g: GoalFull, s: HistoryStats | null): { n: number; unit: 'day' | 'week' } {
  if (isHabitGoal(g)) return { n: weeksMetRun((g.past_weeks ?? []) as HabitWeek[], g.met), unit: 'week' }
  if (isEveryDayTime(g)) return { n: nightStreak(g.recent ?? []), unit: 'day' }
  return { n: s?.streak ?? 0, unit: 'day' }
}

function story(goals: GoalFull[], stats: (HistoryStats | null)[]) {
  if (goals.length === 0) {
    return {
      headline: (
        <>
          Pick something <em>to aim for</em>.
        </>
      ),
      lede: 'Set a target for steps, sleep, active minutes, bedtime or wake time, and every day gets marked against it, with a streak to keep going.',
    }
  }
  // Habit goals (N nights or days a week) are judged by the week, not "the latest day".
  const daily = goals.filter((g) => !isHabitGoal(g))
  const final = daily.filter((g) => g.current !== null && !g.in_progress)
  const met = final.filter((g) => g.met).length
  const best = goals
    .map((g, i) => ({ g, run: runOf(g, stats[i]) }))
    .filter((x) => x.run.n > 0)
    .sort((a, b) => (a.run.unit === b.run.unit ? b.run.n - a.run.n : a.run.unit === 'week' ? 1 : -1))[0]
  const inProgress = daily.filter((g) => g.in_progress).length
  const habits = goals.filter((g) => isHabitGoal(g))
  const openHabits = habits.filter((g) => !g.met).length
  const ledeParts: string[] = []
  // Two goals of one metric are told apart by their kind: "steps (every day)".
  const bestName = best
    ? `${metaFor(best.g.metric).label.toLowerCase()}${goals.filter((g) => g.metric === best.g.metric).length > 1 && kindSuffix(best.g) ? ` (${kindSuffix(best.g)})` : ''}`
    : ''
  if (best) ledeParts.push(`Your best run going is a ${best.run.n}-${best.run.unit} ${bestName} streak.`)
  else ledeParts.push('No streak running right now. The next full day is a fresh start.')
  if (inProgress) ledeParts.push(`${plural(inProgress, 'goal')} still filling up today.`)
  if (openHabits) ledeParts.push(`${plural(openHabits, 'weekly goal')} still open this week.`)

  if (goals.length === 1 && stats[0]) {
    const s = stats[0]
    return {
      headline: (
        <>
          You hit your {metaFor(goals[0].metric).noun} goal on{' '}
          <em>
            {s.met} of the last {plural(s.judged, 'day')}
          </em>
          .
        </>
      ),
      lede: ledeParts.join(' '),
    }
  }
  return {
    headline:
      final.length === 0 && habits.length > 0 ? (
        <>
          <em>
            {habits.filter((g) => g.met).length} of {plural(habits.length, 'weekly goal')}
          </em>{' '}
          met this week.
        </>
      ) : final.length === 0 ? (
        <>
          Your goals are <em>waiting for data</em>.
        </>
      ) : (
        <>
          <em>
            {met} of {plural(final.length, 'goal')}
          </em>{' '}
          met on the latest day.
        </>
      ),
    lede: ledeParts.join(' '),
  }
}

function HowItWorks() {
  const steps: { icon: 'target' | 'steps' | 'zone'; title: string; body: string }[] = [
    { icon: 'target', title: 'Choose a metric', body: 'Steps, sleep, active zone minutes, energy, calories, bedtime or wake time.' },
    { icon: 'steps', title: 'Set a target', body: 'Start from a suggestion or your own 28-day average. Active minutes are a weekly total.' },
    { icon: 'zone', title: 'Watch the streak', body: 'Each day is marked met or short, and today shows as in progress. Bedtime and wake time count nights a week.' },
  ]
  return (
    <Card as="section" aria-labelledby="goals-empty" className="grid gap-5">
      <EmptyState title={<span id="goals-empty">No goals yet</span>} icon="info">
        Add your first goal and it appears here with a progress ring and the last two weeks against the target.
      </EmptyState>
      <ol className="m-0 grid list-none gap-4 p-0 @[576px]:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="grid content-start gap-1.5">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-main-tint text-main-text">
              <GoalIcon name={s.icon} size={20} />
            </span>
            <span className="font-heading text-lg font-bold">
              {i + 1}. {s.title}
            </span>
            <span className="text-[0.9375rem] text-fg-muted">{s.body}</span>
          </li>
        ))}
      </ol>
    </Card>
  )
}

export function Goals() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['goals'], queryFn: fetchGoalsFull })
  const goals = data?.goals ?? []
  const results = data?.results ?? []
  const queryClient = useQueryClient()
  // The control to keep focused after a move: the card re-renders in its new place.
  const focusAfterMove = useRef<{ id: number; dir: 'up' | 'down' } | null>(null)
  const reorder = useMutation({
    mutationFn: saveGoalOrder,
    onMutate: async (ids: number[]) => {
      await queryClient.cancelQueries({ queryKey: ['goals'] })
      const previous = queryClient.getQueryData<GoalsResponse>(['goals'])
      if (previous) {
        const byId = new Map(previous.goals.map((g) => [g.id, g]))
        queryClient.setQueryData(['goals'], {
          ...previous,
          goals: ids.map((id) => byId.get(id)).filter((g): g is GoalFull => !!g),
        })
      }
      return { previous }
    },
    onError: (_err, _ids, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(['goals'], ctx.previous)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['goals'] }),
  })
  function move(index: number, dir: 'up' | 'down') {
    const to = dir === 'up' ? index - 1 : index + 1
    if (to < 0 || to >= goals.length) return
    const ids = goals.map((g) => g.id)
    ;[ids[index], ids[to]] = [ids[to], ids[index]]
    focusAfterMove.current = { id: goals[index].id, dir }
    reorder.mutate(ids)
  }
  useLayoutEffect(() => {
    const target = focusAfterMove.current
    if (!target) return
    focusAfterMove.current = null
    const other = target.dir === 'up' ? 'down' : 'up'
    const el = document.getElementById(`goal-${target.id}-${target.dir}`) ?? document.getElementById(`goal-${target.id}-${other}`)
    el?.focus()
  }, [goals])
  const todayKey = localDateKey()
  const metrics = Array.from(new Set(goals.filter((g) => !isTotalWeekly(g) && !isTimeGoal(g)).map(seriesMetric)))

  const trends = useQueries({
    queries: metrics.map((metric) => ({
      queryKey: ['goalSeries', metric, HISTORY_DAYS],
      queryFn: () => fetchGoalSeries(metric, HISTORY_DAYS),
    })),
  })
  const trendFor = (g: GoalFull) => trends[metrics.indexOf(seriesMetric(g))]

  const stats = goals.map((g) => {
    const t = isTotalWeekly(g) || isTimeGoal(g) ? undefined : trendFor(g)?.data
    return t && t.points.length > 0
      ? historyStats(t.points, g.target, g.direction, todayKey, todayKey, metaFor(g.metric, g.days_per_week != null).accumulates, HISTORY_DAYS)
      : null
  })
  const levers = leversLine(goals)
  const metCount = goals.filter((g) => g.met && !g.in_progress).length
  const { headline, lede } = story(goals, stats)
  // The story reads the goal histories too: show the page once they're in (or failed), so
  // the headline doesn't rewrite itself and push the cards down a moment later.
  const ready = !!data && trends.every((t) => t.isFetched)
  const loading = isLoading || (!!data && !ready)

  return (
    <div>
      <Masthead
        kicker="Field notes · Goals"
        title="Goals"
        meta={ready && goals.length > 0 ? <span>{plural(goals.length, 'goal')} · {metCount} met</span> : undefined}
      />
      {ready && <StoryHeadline coachPage="goals" headline={headline} lede={lede} />}
      {!ready && (loading ? <StorySkeleton /> : <div className="pt-6" />)}

      {loading && (
        <div className="grid gap-5">
          <p className="sr-only" role="status">
            Loading goals…
          </p>
          <Skeleton className="h-[280px] rounded-card" />
          <Skeleton className="h-[280px] rounded-card" />
        </div>
      )}
      {isError && (
        <EmptyState title="Couldn't load goals" icon="alert">
          The backend didn't answer. Check it's running, then reload.
        </EmptyState>
      )}

      {ready && (
        <div className="grid grid-cols-1 items-start gap-6 @[704px]:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] @[1180px]:grid-cols-1">
          <div className="grid min-w-0 grid-cols-1 gap-5">
            {goals.length === 0 ? (
              <HowItWorks />
            ) : (
              <>
                <p aria-live="polite" className="m-0 text-sm font-semibold text-attention-text empty:hidden">
                  {reorder.isError && "Couldn't save the new order. It's back as it was."}
                </p>
                {goals.map((goal, index) => (
                  <GoalCard
                    key={goal.id}
                    goal={goal}
                    history={isTotalWeekly(goal) || isTimeGoal(goal) ? undefined : trendFor(goal)?.data}
                    historyLoading={isTotalWeekly(goal) || isTimeGoal(goal) ? false : trendFor(goal)?.isLoading}
                    levers={levers}
                    todayKey={todayKey}
                    onMove={
                      goals.length > 1
                        ? {
                            up: index > 0 ? () => move(index, 'up') : null,
                            down: index < goals.length - 1 ? () => move(index, 'down') : null,
                          }
                        : undefined
                    }
                  />
                ))}
                <Results results={results} />
              </>
            )}
          </div>
          <div className="@[704px]:sticky @[704px]:top-6 @[1180px]:static">
            <AddGoal existing={goals} emphasised={goals.length === 0} />
          </div>
        </div>
      )}
    </div>
  )
}
