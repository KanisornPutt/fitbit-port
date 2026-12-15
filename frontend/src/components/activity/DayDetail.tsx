/* The selected day, beside the calendar (below it on narrow screens), sized
   to its content: steps vs goal as a bar, active and sitting time as two
   facts, then that day's workouts. */

import { Link } from 'react-router'
import type { Workout } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { CountUp, Crossfade } from '../Motion'
import { Card, Metric, ProgressBar, SectionLabel, StatusPill } from '../ui'
import { workoutMinutes } from './activityModel'
import { WorkoutRow } from './Workouts'

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card-sm bg-surface-2 px-3 py-2.5">
      <span className="block text-sm text-fg-muted">{label}</span>
      <span className="font-heading text-lg font-bold tabular-nums">{children}</span>
    </div>
  )
}

export function DayDetail({
  date,
  todayKey,
  steps,
  goal,
  activeMinutes,
  sedentaryMinutes,
  workouts,
}: {
  date: string
  todayKey: string
  steps: number | undefined
  goal: number | null
  activeMinutes: number | undefined
  sedentaryMinutes: number | undefined
  workouts: Workout[]
}) {
  const isToday = date === todayKey
  const ratio = steps !== undefined && goal ? steps / goal : null
  const maxMinutes = Math.max(30, ...workouts.map(workoutMinutes))
  return (
    <Card as="article" aria-live="polite" className="self-start">
      <Crossfade k={date}>
      <SectionLabel className="mb-0">Selected day</SectionLabel>
      <h2 className="mt-1 font-heading text-2xl font-bold tabular-nums">{formatDay(date)}</h2>
      {steps === undefined ? (
        <p className="mt-2 mb-0 text-fg-muted">
          {isToday ? 'No steps synced yet today.' : 'No activity synced for this day.'}
        </p>
      ) : (
        <div className="mt-3 grid gap-3.5">
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div>
              <Metric className="text-[2.5rem] text-fg tabular-nums">
                <CountUp value={steps} format={(n) => formatNumber(Math.round(n))} />
              </Metric>
              <span className="ml-1.5 text-fg-muted">steps{isToday ? ' so far' : ''}</span>
            </div>
            {ratio !== null &&
              (isToday ? (
                <StatusPill status="info">In progress · {Math.round(ratio * 100)}%</StatusPill>
              ) : ratio >= 1 ? (
                <StatusPill status="good">Goal met · {Math.round(ratio * 100)}%</StatusPill>
              ) : (
                <StatusPill status="neutral" icon={null}>
                  {Math.round(ratio * 100)}% of goal
                </StatusPill>
              ))}
          </div>
          {goal !== null && (
            <div>
              <ProgressBar progress={Math.min(1, (steps ?? 0) / (Math.max(goal, steps ?? 0) || 1))} color="var(--c-steps)" marker={goal / Math.max(goal, steps ?? 0)} />
              <div className="mt-1 flex justify-between text-[0.8125rem] text-fg-muted">
                <span>0</span>
                <span>goal {formatNumber(goal)}</span>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Fact label="Active zone min">{activeMinutes === undefined ? '—' : <CountUp value={activeMinutes} format={(n) => formatNumber(Math.round(n))} />}</Fact>
            <Fact label="Sitting time">{sedentaryMinutes === undefined ? '—' : <CountUp value={sedentaryMinutes} format={formatDuration} />}</Fact>
          </div>
        </div>
      )}
      <div className="mt-4">
        <div className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
          Workouts {workouts.length > 0 && <span className="tabular-nums">· {workouts.length}</span>}
        </div>
        {workouts.length === 0 ? (
          <p className="mt-1.5 mb-0 text-fg-muted">None logged this day.</p>
        ) : (
          <ul className="m-0 mt-1 list-none p-0">
            {workouts.map((w) => (
              <WorkoutRow key={w.id} workout={w} maxMinutes={maxMinutes} />
            ))}
          </ul>
        )}
      </div>
      {date <= todayKey && (
        <Link to={`/vitals?day=${date}`} className="mt-3 inline-flex min-h-11 items-center font-semibold text-main-text underline underline-offset-2">
          Heart rate for this day →
        </Link>
      )}
      </Crossfade>
    </Card>
  )
}
