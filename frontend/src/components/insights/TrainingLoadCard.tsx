/* FR-016 training load vs. recovery: the verdict in words, backed by the two
   14-day series it's computed from (active zone minutes as load, HRV as the
   recovery proxy), each with its trend line. */

import { useQuery } from '@tanstack/react-query'
import { type TrainingLoad, fetchTrend } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import { Skeleton } from '../Motion'
import { Icon } from '../icons'
import { makePin } from '../../lib/pins'
import { Card, CardHead, EmptyState, LegendItem, StatusPill } from '../ui'
import { addDays } from '../vitals/chartMath'
import { MiniTrend } from './MiniTrend'

type Trend = TrainingLoad['load_trend']

function TrendWord({ trend }: { trend: Trend }) {
  const icon = trend === 'rising' ? 'up' : trend === 'falling' ? 'down' : null
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-fg">
      {icon && <Icon name={icon} size={16} />}
      {trend}
    </span>
  )
}

function Panel({
  title,
  trend,
  metric,
  kind,
  color,
  unit,
  start,
  end,
  windowDays,
}: {
  windowDays: number
  title: string
  trend: Trend
  metric: string
  kind: 'bar' | 'line'
  color: string
  unit: string
  start: string
  end: string
}) {
  const { data } = useQuery({ queryKey: ['insights-trend', metric], queryFn: () => fetchTrend(metric, windowDays) })
  const points = (data?.points ?? []).filter((p) => p.date >= start && p.date <= end)
  return (
    <figure className="m-0 min-w-0">
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.9375rem]">
        <span className="font-semibold">{title}</span>
        <span className="text-fg-muted">
          trend <TrendWord trend={trend} />
        </span>
      </figcaption>
      {points.length > 1 ? (
        <MiniTrend
          points={points}
          start={start}
          end={end}
          kind={kind}
          color={color}
          unit={unit}
          ariaLabel={`${title}, last ${windowDays} days, trend ${trend}`}
        />
      ) : (
        data ? (
        <p className="m-0 text-sm text-fg-muted">Not enough days synced to draw this yet.</p>
      ) : (
        <>
          <p className="sr-only" role="status">
            Loading…
          </p>
          <Skeleton className="h-[120px] w-full" />
        </>
      )
      )}
    </figure>
  )
}

export function TrainingLoadCard({ load, windowDays }: { load: TrainingLoad; windowDays: number }) {
  const end = localDateKey()
  const start = addDays(end, -(windowDays - 1))

  return (
    <Card as="section" aria-labelledby="training-load-h" className="@[704px]:col-span-2">
      <CardHead
        id="training-load-h"
        title="Training load vs. recovery"
        aside={`last ${windowDays} days`}
        ask={
          load.status === 'insufficient_data'
            ? undefined
            : makePin(
                'Training load vs. recovery',
                { training_load: load.load_trend, recovery: load.recovery_trend, overreaching: load.overreaching ? 'yes' : 'no' },
                { metric: 'training_load', range: `${start} to ${end}` },
              )
        }
      />
      {load.status === 'insufficient_data' ? (
        <EmptyState title="Not enough data yet" icon="clock">
          This compares your active zone minutes with your HRV once a week of both has synced.
        </EmptyState>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
            {load.overreaching ? (
              <StatusPill status="attention">Overreaching</StatusPill>
            ) : (
              <StatusPill status="good">No overreaching</StatusPill>
            )}
            <p className="m-0 max-w-[60ch] text-[0.9375rem] text-fg-muted">
              Load is <b className="text-fg">{load.load_trend}</b> and recovery is{' '}
              <b className="text-fg">{load.recovery_trend}</b>.{' '}
              {load.overreaching
                ? 'Training harder while recovery slips is the overreaching pattern: consider an easier few days.'
                : 'Overreaching is load rising while recovery falls.'}
            </p>
          </div>
          <div className="grid gap-6 @[704px]:grid-cols-2">
            <Panel
              title="Load · active zone minutes"
              trend={load.load_trend}
              metric="active_zone_minutes_total"
              kind="bar"
              color="var(--c-steps)"
              unit="min"
              start={start}
              end={end}
              windowDays={windowDays}
            />
            <Panel
              title="Recovery · HRV"
              trend={load.recovery_trend}
              metric="heart_rate_variability_ms"
              kind="line"
              color="var(--c-hrv-text)"
              unit="ms"
              start={start}
              end={end}
              windowDays={windowDays}
            />
          </div>
          <div className="mt-3 text-sm text-fg-muted">
            <LegendItem color="var(--fg)" kind="dashed">
              {windowDays}-day trend
            </LegendItem>
          </div>
        </>
      )}
    </Card>
  )
}
