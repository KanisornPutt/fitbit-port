/* Steps today vs. the Steps goal. Today is always "in progress": a ring and
   "to go", never a met/missed verdict. The past week is a bar chart with the
   goal drawn as a dashed line and today's bar hatched. */

import { drawProps, useInnerMotion } from '../../lib/motion'
import { CountUp } from '../Motion'
import { Link } from 'react-router'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { MetricSummary } from '../../lib/api'
import { AXIS_TICK, GRID, niceTicks, tooltipProps, useChartAnimation } from '../../lib/chart'
import { formatDay, formatWeekday, localDateKey, parseDateKey } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead, EmptyState, LegendItem, Note, ProgressRing, SectionLabel, StatusPill } from '../ui'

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
  const animation = useChartAnimation()
  const data = lastSevenDays(trend.points, today)
  const values = data.map((d) => d.steps).filter((v): v is number => v !== null)
  if (values.length === 0) return <Note>No steps synced in the past week.</Note>
  const ticks = niceTicks(0, Math.max(...values, goal ?? 0))
  const fmtTick = (v: number) => formatNumber(v)
  return (
    <figure className="m-0 min-w-0" role="group" aria-label={`Daily steps for the past week${goal ? ` against the ${formatNumber(goal)} goal` : ''}; today in progress`}>
      <div className="mb-1 text-xs text-fg-muted">steps</div>
      <ResponsiveContainer width="100%" aspect={2.6} minHeight={140} maxHeight={200}>
        <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
          <defs>
            <pattern id="today-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--main-tint)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--main)" strokeWidth="2" />
            </pattern>
          </defs>
          <CartesianGrid {...GRID} />
          <XAxis
            dataKey="date"
            tickFormatter={(d: string) => (d === today ? 'Today' : formatWeekday(d))}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: 'var(--rule)' }}
            interval={0}
          />
          <YAxis width={48} ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} interval={0} tickFormatter={fmtTick} tick={AXIS_TICK} tickLine={false} axisLine={false} />
          <Tooltip {...tooltipProps(fmtTick)} />
          {goal && (
            <ReferenceLine
              y={goal}
              stroke="var(--ink-text)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              label={{ value: `goal ${formatNumber(goal)}`, position: 'insideTopRight', fontSize: 12, fill: 'var(--ink-text)', fontWeight: 700 }}
            />
          )}
          <Bar dataKey="steps" name="Steps" radius={[4, 4, 0, 0]} maxBarSize={28} {...animation}>
            {data.map((d) => (
              <Cell
                key={d.date}
                fill={d.date === today ? 'url(#today-hatch)' : 'var(--c-steps)'}
                stroke={d.date === today ? 'var(--main)' : undefined}
                strokeWidth={d.date === today ? 1.5 : 0}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <figcaption className="mt-2.5 flex flex-wrap gap-x-[18px] gap-y-1.5 text-sm">
        <LegendItem color="var(--c-steps)">Steps</LegendItem>
        {goal && (
          <LegendItem color="var(--ink-text)" kind="dashed">
            {formatNumber(goal)} goal
          </LegendItem>
        )}
        {data.some((d) => d.date === today && d.steps !== null) && (
          <LegendItem color="repeating-linear-gradient(45deg, var(--main-tint) 0 2px, var(--main) 2px 4px)">Today, so far</LegendItem>
        )}
      </figcaption>
    </figure>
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
        title="Steps today"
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
        <div className="flex flex-wrap items-center gap-5">
          {goal ? (
            <ProgressRing
              progress={stepsToday / goal}
              size={128}
              stroke={12}
              color="var(--c-steps)"
              label={
                <span className="grid text-center leading-tight">
                  <span className="text-2xl font-extrabold tabular-nums">{Math.round((stepsToday / goal) * 100)}%</span>
                  <span className="font-sans text-[0.8125rem] font-normal text-fg-muted">of goal</span>
                </span>
              }
            />
          ) : null}
          <div className="min-w-0">
            <div className="font-heading text-[2rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums"><CountUp value={stepsToday} format={(n) => formatNumber(Math.round(n))} /></div>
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
            <p className="mt-2 mb-0 text-sm text-fg-muted">No verdict until the day ends.</p>
          </div>
        </div>
      )}
      {trend && (
        <>
          <SectionLabel className="mt-5 mb-1.5">The past week</SectionLabel>
          <WeekChart trend={trend} goal={goal} today={today} />
        </>
      )}
    </Card>
  )
}
