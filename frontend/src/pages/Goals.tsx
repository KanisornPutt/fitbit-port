import { useQueries, useQuery } from '@tanstack/react-query'
import { AddGoal } from '../components/goals/AddGoal'
import { GoalCard } from '../components/goals/GoalCard'
import { GoalIcon } from '../components/goals/GoalIcon'
import { historyStats, metaFor, type HistoryStats } from '../components/goals/goalMeta'
import { type GoalFull, fetchGoalSeries, fetchGoalsFull } from '../components/goals/goalApi'
import { Card, EmptyState, Masthead, StoryHeadline } from '../components/ui'
import { localDateKey } from '../lib/dates'
import { plural } from '../lib/format'

const HISTORY_DAYS = 14

function story(goals: GoalFull[], stats: (HistoryStats | null)[]) {
  if (goals.length === 0) {
    return {
      headline: (
        <>
          Pick something <em>to aim for</em>.
        </>
      ),
      lede: 'Set a target for steps, sleep, active minutes or a vital sign, and every day gets marked against it, with a streak to keep going.',
    }
  }
  const final = goals.filter((g) => g.current !== null && !g.in_progress)
  const met = final.filter((g) => g.met).length
  const best = stats
    .map((s, i) => ({ s, g: goals[i] }))
    .filter((x) => x.s && x.s.streak > 0)
    .sort((a, b) => (b.s as HistoryStats).streak - (a.s as HistoryStats).streak)[0]
  const inProgress = goals.filter((g) => g.in_progress).length
  const ledeParts: string[] = []
  if (best) ledeParts.push(`Your best run going is a ${best.s!.streak}-day ${metaFor(best.g.metric).label.toLowerCase()} streak.`)
  else ledeParts.push('No streak running right now. The next full day is a fresh start.')
  if (inProgress) ledeParts.push(`${plural(inProgress, 'goal')} still filling up today.`)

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
      final.length === 0 ? (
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
    { icon: 'target', title: 'Choose a metric', body: 'Steps, sleep, active zone minutes, energy, resting heart rate or HRV.' },
    { icon: 'steps', title: 'Set a target', body: 'Start from a suggestion or your own 28-day average. Active minutes are a weekly total.' },
    { icon: 'zone', title: 'Watch the streak', body: 'Each day is marked met or short, and today shows as in progress.' },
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
  const todayKey = localDateKey()
  const metrics = Array.from(new Set(goals.filter((g) => g.period !== 'week').map((g) => g.metric)))

  const trends = useQueries({
    queries: metrics.map((metric) => ({
      queryKey: ['goalSeries', metric, HISTORY_DAYS],
      queryFn: () => fetchGoalSeries(metric, HISTORY_DAYS),
    })),
  })
  const trendFor = (metric: string) => trends[metrics.indexOf(metric)]

  const stats = goals.map((g) => {
    const t = trendFor(g.metric)?.data
    return t && t.points.length > 0
      ? historyStats(t.points, g.target, g.direction, todayKey, todayKey, metaFor(g.metric).accumulates, HISTORY_DAYS)
      : null
  })
  const metCount = goals.filter((g) => g.met && !g.in_progress).length
  const { headline, lede } = story(goals, stats)

  return (
    <div>
      <Masthead
        kicker="Field notes · Goals"
        title="Goals"
        meta={data && goals.length > 0 ? <span>{plural(goals.length, 'goal')} · {metCount} met</span> : undefined}
      />
      {data && <StoryHeadline coachPage="goals" headline={headline} lede={lede} />}
      {!data && <div className="pt-6" />}

      {isLoading && <p className="text-fg-muted">Loading goals…</p>}
      {isError && (
        <EmptyState title="Couldn't load goals" icon="alert">
          The backend didn't answer. Check it's running, then reload.
        </EmptyState>
      )}

      {data && (
        <div className="grid grid-cols-1 items-start gap-6 @[704px]:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] @[1180px]:grid-cols-1">
          <div className="grid min-w-0 grid-cols-1 gap-5">
            {goals.length === 0 ? (
              <HowItWorks />
            ) : (
              <>
                {goals.map((goal) => (
                  <GoalCard
                    key={goal.id}
                    goal={goal}
                    history={trendFor(goal.metric)?.data}
                    historyLoading={trendFor(goal.metric)?.isLoading}
                    todayKey={todayKey}
                  />
                ))}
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
