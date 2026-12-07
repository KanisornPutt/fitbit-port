/* FR-017 sedentary pattern as a strip of the last 14 completed days: one bar
   per day against the flag line, the days at or above it marked ▲ and the
   current streak outlined. Amber (warn), never red: sitting a lot is worth a
   nudge, not an alarm. */

import { useQuery } from '@tanstack/react-query'
import { type SedentaryResult, fetchTrend } from '../../lib/api'
import { localDateKey, parseDateKey } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { plural } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead, StatusPill } from '../ui'
import { SvgText } from '../vitals/SvgText'
import { addDays, clamp, daysBetween, useMeasuredWidth } from '../vitals/chartMath'

const DAYS = 14
const PAD = { l: 6, r: 6, t: 22, b: 22 }

function Strip({
  days,
  threshold,
  streak,
}: {
  days: { date: string; value: number | null }[]
  threshold: number
  streak: number
}) {
  const [ref, width] = useMeasuredWidth(420)
  const height = Math.round(clamp(width / 2.6, 110, 190))
  const iw = width - PAD.l - PAD.r
  const ih = height - PAD.t - PAD.b
  const max = Math.max(threshold * 1.2, ...days.map((d) => d.value ?? 0))
  const slot = iw / days.length
  const bw = Math.min(26, slot * 0.66)
  const y = (v: number) => PAD.t + ih * (1 - v / max)
  const streakFrom = days.length - streak

  return (
    <div ref={ref} className="min-w-0 overflow-hidden">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" className="block" data-chart="sedentary-strip"
        aria-label={`Sedentary time for the last ${days.length} completed days against the ${formatDuration(threshold)} flag line`}>
        {streak > 0 && (
          <rect
            x={PAD.l + slot * streakFrom + 1}
            y={PAD.t - 4}
            width={slot * streak - 2}
            height={ih + 8}
            rx={6}
            fill="none"
            stroke="var(--warn-text)"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        )}
        {days.map((d, i) => {
          const cx = PAD.l + slot * (i + 0.5)
          const over = d.value !== null && d.value >= threshold
          return (
            <g key={d.date}>
              {d.value === null ? (
                <rect x={cx - bw / 2} y={PAD.t + ih - 3} width={bw} height={3} rx={1.5} fill="var(--track)" />
              ) : (
                <rect x={cx - bw / 2} y={y(d.value)} width={bw} height={PAD.t + ih - y(d.value)} rx={3}
                  fill={over ? 'var(--warn)' : 'var(--rule-strong)'}>
                  <title>{`${d.date}: ${formatDuration(d.value)} sedentary${over ? ' (at or above the flag line)' : ''}`}</title>
                </rect>
              )}
              {over && (
                <SvgText x={cx} y={y(d.value!) - 4} anchor="middle" color="var(--warn-text)" weight={700}>
                  ▲
                </SvgText>
              )}
              {(slot >= 20 || i % 2 === days.length % 2 || i === days.length - 1) && (
                <SvgText x={cx} y={height - 6} anchor="middle">
                  {parseDateKey(d.date).getDate()}
                </SvgText>
              )}
            </g>
          )
        })}
        <line x1={PAD.l} x2={PAD.l + iw} y1={y(threshold)} y2={y(threshold)} stroke="var(--warn-text)" strokeWidth={1.5} strokeDasharray="6 4" />
        <SvgText x={PAD.l + 2} y={y(threshold) - 6} color="var(--warn-text)" weight={600} halo>
          {`flag line ${formatDuration(threshold)}`}
        </SvgText>
      </svg>
    </div>
  )
}

export function SedentaryCard({ sedentary, minStreak }: { sedentary: SedentaryResult; minStreak: number }) {
  // Only completed days count (today is still accumulating), as in the backend.
  const end = addDays(localDateKey(), -1)
  const start = addDays(end, -(DAYS - 1))
  const { data } = useQuery({ queryKey: ['insights-trend', 'sedentary_minutes'], queryFn: () => fetchTrend('sedentary_minutes', DAYS + 1) })
  const byDate = new Map((data?.points ?? []).map((p) => [p.date, p.value]))
  const days = Array.from({ length: daysBetween(start, end) + 1 }, (_, i) => {
    const date = addDays(start, i)
    return { date, value: byDate.get(date) ?? null }
  })
  const known = days.filter((d) => d.value !== null)
  const over = known.filter((d) => d.value! >= sedentary.threshold_minutes).length
  const streak = sedentary.current_streak_days

  return (
    <Card as="section" aria-labelledby="sedentary-h">
      <CardHead
        id="sedentary-h"
        title="Sitting streak"
        ask={makePin(
          'Sitting streak',
          {
            current_streak_days: streak,
            streak_flagged_at_days: minStreak,
            line_minutes: sedentary.threshold_minutes,
            days_at_or_above_line: known.length ? `${over} of ${known.length}` : null,
          },
          { metric: 'sedentary_minutes', range: `${start} to ${end}` },
        )}
        aside={sedentary.flagged ? <StatusPill status="warn">{plural(streak, 'day')} in a row</StatusPill> : undefined}
      />
      <p className="mt-0 mb-4 text-[0.9375rem] text-fg-muted">
        {streak === 0 ? (
          <>
            <b className="text-fg">No current streak.</b>{' '}
          </>
        ) : (
          <>
            <b className="text-fg">{plural(streak, 'day')} in a row</b> at or above the line
            {sedentary.flagged ? ': worth a few short walk breaks. ' : '. '}
          </>
        )}
        {known.length > 0 && <>{over} of the last {plural(known.length, 'day')} reached it. </>}A streak of{' '}
        {minStreak} days gets flagged.
      </p>
      {known.length > 0 ? (
        <Strip days={days} threshold={sedentary.threshold_minutes} streak={streak} />
      ) : (
        <p className="m-0 text-sm text-fg-muted">{data ? 'No sedentary data for these days yet.' : 'Loading…'}</p>
      )}
    </Card>
  )
}
