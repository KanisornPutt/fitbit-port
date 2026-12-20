/* Insights → Training load, top: 14 days side by side, daily heart load (plum bars) and HRV (line),
   each with its dashed least-squares trend and a word for it, so load can be read against recovery day by day.
   Brought back from the pre-0.13 card (which used active zone minutes as the load). A trend counts as rising or
   falling only when its line moves at least 5% of the average across the window; smaller tilts read "steady".
   The 14 days follow the week selected in the weekly chart below: this week shows the last 14 days (to today);
   an earlier week shows that week and the one before it. */

import { useQuery } from '@tanstack/react-query'
import { type HeartLoadWeek, fetchTrend } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import { shortDay } from '../heartload/heartLoadModel'
import { Skeleton } from '../Motion'
import { Icon } from '../icons'
import { LegendItem } from '../ui'
import { type DatedValue, addDays, linearFit } from '../vitals/chartMath'
import { MiniTrend } from './MiniTrend'

export const PAIR_DAYS = 14
const MIN_CHANGE = 0.05

export type TrendWord = 'rising' | 'falling' | 'steady' | null

/** rising / falling when the trend line moves at least 5% of the mean over the window; null under 4 days. */
export function trendWord(points: DatedValue[]): TrendWord {
  if (points.length < 4) return null
  const values = points.map((p) => p.value)
  const fit = linearFit(values)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  if (!fit || mean <= 0) return 'steady'
  const change = (fit.at(values.length - 1) - fit.at(0)) / mean
  return change >= MIN_CHANGE ? 'rising' : change <= -MIN_CHANGE ? 'falling' : 'steady'
}

/** The window's days from the heart-load weeks: days with a value, up to `end`. */
export function loadPoints(weeks: HeartLoadWeek[], start: string, end: string): DatedValue[] {
  return weeks
    .flatMap((w) => w.days)
    .filter((d) => d.date >= start && d.date <= end && d.load !== null)
    .map((d) => ({ date: d.date, value: Math.round(d.load as number) }))
}

function Word({ word }: { word: TrendWord }) {
  if (word === null) return <span className="text-fg-muted">too few days</span>
  const icon = word === 'rising' ? 'up' : word === 'falling' ? 'down' : null
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-fg" data-testid="pair-trend">
      {icon && <Icon name={icon} size={16} />}
      {word}
    </span>
  )
}

function Panel({
  title,
  points,
  loading,
  kind,
  color,
  unit,
  start,
  end,
  testId,
}: {
  title: string
  points: DatedValue[]
  loading?: boolean
  kind: 'bar' | 'line'
  color: string
  unit: string
  start: string
  end: string
  testId: string
}) {
  const word = trendWord(points)
  return (
    <figure className="m-0 min-w-0" data-testid={testId}>
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.9375rem]">
        <span className="font-semibold">{title}</span>
        <span className="text-fg-muted">
          trend <Word word={word} />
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
          ariaLabel={`${title}, ${start} to ${end}${word ? `, trend ${word}` : ''}`}
        />
      ) : loading ? (
        <>
          <p className="sr-only" role="status">
            Loading…
          </p>
          <Skeleton className="h-[120px] w-full" />
        </>
      ) : (
        <p className="m-0 text-sm text-fg-muted">Not enough days synced to draw this yet.</p>
      )}
    </figure>
  )
}

/** The 14-day window for the selected week: to today for this week, else that week and the one before. */
export function pairWindow(weeks: HeartLoadWeek[], idx: number, today: string = localDateKey()): { start: string; end: string; current: boolean } {
  const current = idx >= weeks.length - 1
  const end = current ? today : weeks[idx].end
  return { start: addDays(end, -(PAIR_DAYS - 1)), end, current }
}

export function LoadRecoveryPair({ weeks, idx }: { weeks: HeartLoadWeek[]; idx: number }) {
  const { start, end, current } = pairWindow(weeks, idx)
  // One HRV fetch covers every week the chart can select (plus the week before the first).
  const hrvDays = Math.min(365, (weeks.length + 2) * 7)
  const hrv = useQuery({ queryKey: ['insights-trend', 'heart_rate_variability_ms', hrvDays], queryFn: () => fetchTrend('heart_rate_variability_ms', hrvDays) })
  const load = loadPoints(weeks, start, end)
  const hrvPoints = (hrv.data?.points ?? []).filter((p) => p.date >= start && p.date <= end)
  const lw = trendWord(load)
  const hw = trendWord(hrvPoints)
  const pattern = lw === 'rising' && hw === 'falling'

  return (
    <div className="mb-5 border-b border-rule pb-5" data-testid="tl-pair" data-start={start} data-end={end}>
      <h3 className="m-0 mb-1 font-heading text-base font-bold" data-testid="tl-pair-h">
        Day by day · {current ? `last ${PAIR_DAYS} days` : `weeks of ${shortDay(start)} and ${shortDay(addDays(start, 7))}`}
      </h3>
      <p className="m-0 mb-4 max-w-[68ch] text-[0.9375rem] text-fg-muted" data-testid="tl-pair-line">
        {lw && hw ? (
          <>
            Heart load is <b className="text-fg">{lw}</b> and HRV is <b className="text-fg">{hw}</b>.{' '}
            {pattern ? 'Load climbing while HRV slips is the pattern to watch: an easier day or two can help.' : 'The one to watch is load rising while HRV falls.'}
          </>
        ) : (
          'Load and HRV side by side; the trend words appear once a few days of each have synced.'
        )}
      </p>
      <div className="grid gap-6 @[704px]:grid-cols-2">
        <Panel title="Load · heart load" points={load} kind="bar" color="var(--c-load)" unit="load" start={start} end={end} testId="pair-load" />
        <Panel
          title="Recovery · HRV"
          points={hrvPoints}
          loading={hrv.isLoading}
          kind="line"
          color="var(--c-hrv-text)"
          unit="ms"
          start={start}
          end={end}
          testId="pair-hrv"
        />
      </div>
      <div className="mt-3 text-sm text-fg-muted">
        <LegendItem color="var(--fg)" kind="dashed">
          {PAIR_DAYS}-day trend
        </LegendItem>
      </div>
    </div>
  )
}
