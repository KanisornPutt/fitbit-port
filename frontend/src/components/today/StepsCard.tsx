/* Steps today vs. the Steps goal. Today is always "in progress": a ring and
   "to go", never a met/missed verdict. The past week is a short bar chart with the
   goal drawn as a dashed line and today's bar hatched (0.13 Compact size). */

import { drawProps, useInnerMotion } from '../../lib/motion'
import { CountUp } from '../Motion'
import { Link } from 'react-router'
import type { MetricSummary } from '../../lib/api'
import { formatDay, localDateKey, parseDateKey } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead, CardTitleLink, EmptyState, Note, ProgressRing, StatusPill } from '../ui'
import { CompactWeekBars } from './CompactWeekBars'

/** The 7 days ending `today`, missing days as null (gaps, never zeros). */
function lastSevenDays(points: { date: string; value: number }[], today: string) {
  const byDate = new Map(points.map((p) => [p.date, p.value]))
  const end = parseDateKey(today)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6 + i)
    const key = localDateKey(d)
    return { date: key, steps: byDate.get(key) ?? null }
  })
}

/** RM-07c: the goal-met check mark; draws in once on the page's first view. */
function GoalCheck() {
  const draw = drawProps(useInnerMotion())
  return (
    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden="true" className="mr-1 inline-block align-[-2px] text-good-text">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" {...draw} />
    </svg>
  )
}

function WeekChart({ trend, goal, today }: { trend: MetricSummary; goal: number | null; today: string }) {
  const days = lastSevenDays(trend.points, today).map((d) => ({ date: d.date, value: d.steps }))
  if (days.every((d) => d.value === null)) return <Note>No steps synced in the past week.</Note>
  return (
    <CompactWeekBars
      days={days}
      today={today}
      color="var(--c-steps)"
      line={goal}
      lineLabel={goal ? `goal ${formatNumber(goal)}` : ''}
      name="Steps"
      label={`Daily steps for the past week${goal ? ` against the ${formatNumber(goal)} goal` : ''}; today in progress`}
      format={(v) => formatNumber(Math.round(v))}
    />
  )
}

export function StepsCard({
  stepsToday,
  goal,
  trend,
  today,
}: {
  stepsToday: number | null
  goal: number | null
  trend: MetricSummary | undefined
  today: string
}) {
  const latest = trend?.points.at(-1)
  return (
    <Card as="article" aria-labelledby="steps-h">
      <CardHead
        id="steps-h"
        title={<CardTitleLink to={{ pathname: '/activity', hash: '#steps' }} page="Activity" testId="steps-title">Steps today</CardTitleLink>}
        aside={<StatusPill status="info">In progress</StatusPill>}
        ask={
          stepsToday === null
            ? undefined
            : makePin(
                `Steps today · ${formatNumber(stepsToday)}`,
                {
                  steps_so_far: stepsToday,
                  goal: goal,
                  week_avg: trend?.avg_7d != null ? Math.round(trend.avg_7d) : null,
                  day_in_progress: 'yes',
                },
                { metric: 'steps', range: today },
              )
        }
      />
      {stepsToday === null ? (
        <EmptyState title="Today's steps haven't synced yet" icon="clock">
          {latest && latest.date !== today
            ? `The latest synced day is ${formatDay(latest.date)}: ${formatNumber(latest.value)} steps.`
            : 'They will appear here after your tracker syncs.'}
        </EmptyState>
      ) : (
        <div className="flex items-center gap-4">
          {goal ? (
            <ProgressRing
              progress={stepsToday / goal}
              size={88}
              stroke={10}
              color="var(--c-steps)"
              label={<span className="text-lg font-extrabold tabular-nums">{Math.round((stepsToday / goal) * 100)}%</span>}
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="font-heading text-[1.75rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums"><CountUp value={stepsToday} format={(n) => formatNumber(Math.round(n))} /></div>
            <div className="mt-1 text-sm text-fg-muted">
              {goal ? (
                <>
                  of <span className="tabular-nums">{formatNumber(goal)}</span> steps ·{' '}
                  {stepsToday >= goal ? <><GoalCheck />goal reached so far</> : <><span className="tabular-nums">{formatNumber(goal - stepsToday)}</span> to go</>}
                </>
              ) : (
                <>
                  steps so far ·{' '}
                  <Link to="/goals" className="inline-flex min-h-[44px] items-center font-semibold text-main-text underline">
                    Set a Steps goal
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {trend && (
        <div className="mt-3">
          <WeekChart trend={trend} goal={goal} today={today} />
        </div>
      )}
    </Card>
  )
}
