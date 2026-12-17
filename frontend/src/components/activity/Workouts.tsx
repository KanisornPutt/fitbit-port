/* Workouts: an icon per activity kind, compact rows, grouped by day, capped
   with "Show more" (backlog: the old list was 2,742px of unbounded text). */

import { useState } from 'react'
import { Link } from 'react-router'
import type { Workout } from '../../lib/api'
import { formatClock, formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead } from '../ui'
import { type ActivityKind, groupWorkoutsByDay, workoutKind, workoutMinutes, workoutName, workoutStats, workoutVitalsUrl } from './activityModel'

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const ICON_PATHS: Record<ActivityKind, React.ReactNode> = {
  walk: (
    <g {...S}>
      <circle cx="13" cy="4.5" r="1.8" />
      <path d="M10 21l2-6 3 3v3M9 12l2-4h3l2 4 3 1M12 8l-1 5" />
    </g>
  ),
  run: (
    <g {...S}>
      <circle cx="15" cy="4.5" r="1.8" />
      <path d="M5 20l4-4 2-1 3 2 1 4M6 11l3-3h5l2 4h3M13 8l-2 6" />
    </g>
  ),
  strength: (
    <g {...S}>
      <path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" />
    </g>
  ),
  cycle: (
    <g {...S}>
      <circle cx="6" cy="16" r="3.5" />
      <circle cx="18" cy="16" r="3.5" />
      <path d="M6 16l4-7h5l3 7M10 9l2 7h-6M14 6h2" />
    </g>
  ),
  other: (
    <g {...S}>
      <path d="M3 12h4l2-5 4 10 2-5h6" />
    </g>
  ),
}

const STEPS_TINT = { background: 'var(--band-steps)', color: 'var(--c-steps-text)' }
const MAIN_TINT = { background: 'var(--main-tint)', color: 'var(--main-text)' }
const KIND_TINT: Record<ActivityKind, React.CSSProperties> = {
  walk: STEPS_TINT,
  run: STEPS_TINT,
  strength: MAIN_TINT,
  cycle: MAIN_TINT,
  other: { background: 'var(--surface-2)', color: 'var(--fg)' },
}

export function WorkoutIcon({ workout, size = 36 }: { workout: Workout; size?: number }) {
  const kind = workoutKind(workout)
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-[10px]" style={{ width: size, height: size, ...KIND_TINT[kind] }}>
      <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6}>
        {ICON_PATHS[kind]}
      </svg>
    </span>
  )
}

/** One workout: icon · name + time · a duration bar · duration and extras. */
export function WorkoutRow({ workout, maxMinutes }: { workout: Workout; maxMinutes: number }) {
  const minutes = workoutMinutes(workout)
  const { km, kcal } = workoutStats(workout)
  const extras = [km !== null ? `${formatNumber(km, 1)} km` : null, kcal !== null ? `${formatNumber(kcal)} kcal` : null].filter(Boolean)
  const name = workoutName(workout)
  return (
    <li className="py-0.5">
      <Link
        to={workoutVitalsUrl(workout)}
        aria-label={`${name} at ${formatClock(workout.start_time)}, ${formatDuration(minutes)}. See its heart rate`}
        className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 rounded-card-sm px-1.5 py-2 text-fg no-underline hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-main"
      >
        <WorkoutIcon workout={workout} />
        <div className="min-w-0">
          <div className="truncate font-semibold">{name}</div>
          <div className="truncate text-sm text-fg-muted tabular-nums">
            {formatClock(workout.start_time)}
            {extras.length > 0 && <> · {extras.join(' · ')}</>}
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="relative hidden h-2 w-20 rounded-full bg-track sm:block">
            <i className="absolute inset-y-0 left-0 rounded-full bg-main" style={{ width: `${Math.min(100, (minutes / maxMinutes) * 100)}%` }} />
          </span>
          <b className="min-w-[4.5ch] text-right font-heading tabular-nums">{formatDuration(minutes)}</b>
        </div>
        <span aria-hidden="true" className="text-xl leading-none text-fg-muted">
          ›
        </span>
      </Link>
    </li>
  )
}

const DAYS_PER_PAGE = 5

export function WorkoutList({ workouts }: { workouts: Workout[] }) {
  const [shown, setShown] = useState(DAYS_PER_PAGE)
  const days = groupWorkoutsByDay(workouts)
  const maxMinutes = Math.max(30, ...workouts.map(workoutMinutes))
  return (
    <Card as="article" aria-labelledby="wo-h">
      <CardHead
        id="wo-h"
        title="Workouts"
        aside={workouts.length ? `${workouts.length} in ${days.length} days · bar = duration` : undefined}
        ask={
          days.length
            ? makePin(
                `Workouts · last ${Math.min(days.length, 5)} days`,
                Object.fromEntries(
                  days.slice(0, 5).map((d) => [d.date, `${d.workouts.map(workoutName).join(', ')} · ${formatDuration(d.minutes)}`]),
                ),
                { metric: 'workouts', range: `${days[Math.min(days.length, 5) - 1].date} to ${days[0].date}` },
              )
            : undefined
        }
      />
      {days.length === 0 ? (
        <p className="m-0 text-fg-muted">No workouts synced yet.</p>
      ) : (
        <>
          <div className="gap-x-8 @[704px]:columns-2">
            {days.slice(0, shown).map((day) => (
              <section key={day.date} aria-label={formatDay(day.date)} className="break-inside-avoid border-t border-border pt-2.5 pb-1">
                <h3 className="flex items-baseline justify-between gap-3 text-[0.9375rem] font-semibold">
                  <span className="tabular-nums">{formatDay(day.date)}</span>
                  <span className="text-sm font-normal text-fg-muted tabular-nums">
                    {day.workouts.length} · {formatDuration(day.minutes)}
                  </span>
                </h3>
                <ul className="m-0 list-none p-0">
                  {day.workouts.map((w) => (
                    <WorkoutRow key={w.id} workout={w} maxMinutes={maxMinutes} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {days.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + DAYS_PER_PAGE)}
              className="mt-3 min-h-11 rounded-full border border-rule px-4 font-semibold text-main-text hover:bg-surface-2"
            >
              Show more ({days.length - shown} more {days.length - shown === 1 ? 'day' : 'days'})
            </button>
          )}
        </>
      )}
    </Card>
  )
}
