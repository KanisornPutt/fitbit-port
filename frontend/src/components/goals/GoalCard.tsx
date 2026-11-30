/* One goal: metric name + status pill, a progress ring in the metric's
   colour, the current value against the target, and the last 14 days.
   "Met"/"to go" follow the backend's direction-aware `met`; today's
   still-filling total is "In progress", never a verdict. */

import type { Goal, MetricSummary } from '../../lib/api'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDay } from '../../lib/dates'
import { formatNumber, plural } from '../../lib/format'
import { Card, Metric, ProgressRing, StatusPill } from '../ui'
import { GoalHistory } from './GoalHistory'
import { GoalIcon } from './GoalIcon'
import { historyStats, metaFor } from './goalMeta'

export function GoalCard({
  goal,
  history,
  historyLoading,
  todayKey,
}: {
  goal: Goal
  history?: MetricSummary
  historyLoading?: boolean
  todayKey: string
}) {
  const meta = metaFor(goal.metric)
  const color = METRIC_COLOR[meta.family]
  const hasData = goal.current !== null && goal.progress !== null
  const lower = goal.direction === 'lower'
  const fmt = (v: number) => formatNumber(v, meta.digits)
  const gap = hasData ? Math.abs((goal.current as number) - goal.target) : 0

  let pill: React.ReactNode
  if (!hasData) pill = <StatusPill status="neutral">No data yet</StatusPill>
  else if (goal.in_progress) pill = <StatusPill status="info">In progress</StatusPill>
  else if (goal.met) pill = <StatusPill status="good">Met</StatusPill>
  else
    pill = (
      <StatusPill status="neutral" icon={lower ? 'up' : 'down'}>
        {lower ? `${fmt(gap)} ${meta.unit} above` : `${fmt(gap)} to go`}
      </StatusPill>
    )

  const stats =
    history && history.points.length > 0
      ? historyStats(history.points, goal.target, goal.direction, todayKey, todayKey, meta.accumulates)
      : null

  return (
    <Card as="article" className="@container grid gap-5" aria-labelledby={`goal-${goal.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`goal-${goal.id}`} className="flex items-center gap-2 font-heading text-[1.25rem] leading-tight font-bold">
          <span className="grid h-9 w-9 place-items-center rounded-full" style={{ background: color.band, color: color.text }}>
            <GoalIcon name={meta.icon} size={20} />
          </span>
          {meta.label}
        </h2>
        {pill}
      </div>

      <div className="grid grid-cols-1 items-center gap-5 @lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @lg:gap-7">
        <div className="flex items-center gap-4">
          <ProgressRing
            progress={goal.progress ?? 0}
            size={92}
            stroke={9}
            color={color.fill}
            label={<span className="text-lg">{hasData ? `${Math.round((goal.progress ?? 0) * 100)}%` : '—'}</span>}
          />
          <div className="min-w-0">
            <div>
              <Metric className="text-[2rem]">{hasData ? fmt(goal.current as number) : '—'}</Metric>
              <span className="ml-1 text-sm text-fg-muted">{meta.unit}</span>
            </div>
            <div className="mt-1 text-sm text-fg-muted">
              target <b className="font-semibold text-fg">{fmt(goal.target)}</b>
              {lower && ' · lower is better'}
            </div>
            {hasData && goal.current_date && (
              <div className="mt-0.5 text-sm text-fg-muted">
                {goal.in_progress ? 'Today so far' : formatDay(goal.current_date)}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0">
          {stats ? (
            <>
              <GoalHistory
                stats={stats}
                target={goal.target}
                family={meta.family}
                unit={meta.unit}
                digits={meta.digits}
                zeroBased={meta.accumulates}
              />
              <p className="m-0 mt-2 text-sm text-fg-muted">
                Met on <b className="font-semibold text-fg">{stats.met} of {plural(stats.judged, 'day')}</b>
                {' · '}
                {stats.streak > 0 ? (
                  <b className="font-semibold text-good-text">{stats.streak}-day streak</b>
                ) : (
                  'no current streak'
                )}
              </p>
            </>
          ) : (
            <p className="m-0 text-sm text-fg-muted">
              {historyLoading
                ? 'Loading the last 14 days…'
                : hasData
                  ? 'No history in the last 14 days.'
                  : 'No synced data yet for this metric. It fills in after the next sync.'}
            </p>
          )}
        </div>
      </div>
    </Card>
  )
}
