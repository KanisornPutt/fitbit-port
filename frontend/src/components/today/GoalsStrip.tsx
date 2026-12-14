/* Goals strip (UX-02): one tile per goal that is set, under the Coach notes.
   Same goals and progress as the Goals page: the data is GET /api/goals
   (shared ['goals'] query) and the wording follows GoalCard, so "Met",
   "In progress" and "to go" always agree. Nothing is invented here. No goals,
   no strip. */

import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDay } from '../../lib/dates'
import { type GoalFull, fetchGoalsFull, isEveryDayTime, isHabitGoal, isTimeGoal, isTotalWeekly } from '../goals/goalApi'
import { formatGoalValue, goalTitle, metaForGoal } from '../goals/goalMeta'
import { StatusPill } from '../ui'

function Tile({ goal }: { goal: GoalFull }) {
  const meta = metaForGoal(goal)
  const color = METRIC_COLOR[meta.family]
  const weekly = isTotalWeekly(goal)
  const habit = isHabitGoal(goal)
  const time = isTimeGoal(goal)
  const everyDayTime = isEveryDayTime(goal)
  const noun = time ? 'nights' : 'days'
  const hasData = goal.current !== null && goal.progress !== null
  const lower = goal.direction === 'lower'
  const fmt = (v: number) => formatGoalValue(meta, v)
  const gap = hasData ? Math.abs((goal.current as number) - goal.target) : 0

  let pill: React.ReactNode
  if (habit) {
    pill = goal.met ? <StatusPill status="good">Goal met</StatusPill> : goal.in_progress ? <StatusPill status="info">In progress</StatusPill> : <StatusPill status="neutral">Not met</StatusPill>
  } else if (!hasData) pill = <StatusPill status="neutral">No data yet</StatusPill>
  else if (goal.met) pill = <StatusPill status="good">Goal met</StatusPill>
  else if (everyDayTime) pill = <StatusPill status="neutral">Not met</StatusPill>
  else if (goal.in_progress) pill = <StatusPill status="info">In progress</StatusPill>
  else
    pill = (
      <StatusPill status="neutral" icon={lower ? 'up' : 'down'}>
        {lower ? `${fmt(gap)} ${meta.unit} above` : `${fmt(gap)} to go`}
      </StatusPill>
    )

  const when = !hasData
    ? null
    : habit
      ? null
      : weekly
      ? 'this week so far'
      : goal.in_progress
        ? 'today so far'
        : goal.current_date
          ? formatDay(goal.current_date)
          : null
  const pct = Math.round(Math.max(0, Math.min(1, goal.progress ?? 0)) * 100)

  return (
    <li className="grid content-start gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5">
        <span className="min-w-0 font-semibold text-fg">{goalTitle(goal)}</span>
        {pill}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-1.5">
        <b className="font-heading text-xl tabular-nums">{hasData ? fmt(goal.current as number) : '—'}</b>
        <span className="text-sm text-fg-muted tabular-nums">
          {time ? (goal.metric === 'bedtime' ? 'bed by ' : 'up by ') : 'of '}
          {fmt(goal.target)}
          {!time && !meta.duration && meta.unit && !weekly ? ` ${meta.unit}` : ''}
          {habit ? ` · ${goal.hits ?? 0}/${goal.needed} ${noun}` : ''}
          {everyDayTime ? ` · ${goal.hits ?? 0}/${goal.judged ?? 0} nights` : ''}
          {weekly && !meta.duration ? ` ${meta.unit}` : ''}
          {weekly && meta.duration ? ' a week' : ''}
          {when ? ` · ${when}` : ''}
          {lower && !time ? ' · lower is better' : ''}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${goalTitle(goal)} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={hasData ? pct : 0}
        className="relative h-2 w-full rounded-full bg-track"
      >
        <div className="h-2 rounded-full" style={{ width: `${hasData ? pct : 0}%`, backgroundColor: color.fill }} />
      </div>
    </li>
  )
}

export function GoalsStrip() {
  const { data } = useQuery({ queryKey: ['goals'], queryFn: fetchGoalsFull })
  const goals = data?.goals ?? []
  if (goals.length === 0) return null
  return (
    <section aria-label="Today's goals" className="mt-5 border-t border-border pt-4">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <h3 className="m-0 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Goals</h3>
        <Link to="/goals" className="inline-flex min-h-11 items-center rounded-full px-3.5 text-sm font-semibold text-main-text no-underline hover:underline">
          All goals
        </Link>
      </div>
      <ul className="m-0 grid list-none grid-cols-1 gap-[18px] p-0 @[770px]:grid-cols-3 @[770px]:gap-8">
        {goals.map((g) => (
          <Tile key={g.id} goal={g} />
        ))}
      </ul>
    </section>
  )
}
