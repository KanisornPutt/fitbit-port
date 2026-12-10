/* Stat row: 7- and 28-day averages, sleep debt, bedtime consistency. Each has
   a small visual, a plain-language hint, and "N of 7 nights synced" when a
   night in the window is missing. */

import type { SleepResponse } from '../../lib/api'
import { formatClock } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { growProps, useInnerMotion } from '../../lib/motion'
import { CountUp } from '../Motion'
import { Icon } from '../icons'
import { StatCard } from '../ui'
import { type Night, averageHint, consistencyHint, debtHint, syncedNote } from './sleepModel'

const orDash = (m: number | null) => (m === null ? '—' : formatDuration(m))
const dur = (m: number | null) => (m === null ? '—' : <CountUp value={m} format={formatDuration} />)

/** A track fill that grows from the left on the card's first view. */
function Fill({ pct, className }: { pct: number; className: string }) {
  const grow = growProps(useInnerMotion(), 0, 'x')
  return <i className={`absolute inset-y-0 left-0 rounded-full ${className} ${grow.className ?? ''}`} style={{ width: `${pct}%`, ...grow.style }} />
}

function GoalBar({ minutes, goal }: { minutes: number | null; goal: number }) {
  return (
    <>
      <div className="relative h-2 rounded-full bg-track" role="img" aria-label={`${orDash(minutes)} of the ${formatDuration(goal)} goal`}>
        <Fill className="bg-sleep" pct={Math.min(100, ((minutes ?? 0) / goal) * 100)} />
        <b className="absolute -top-1 -bottom-1 right-0 w-0.5 bg-ink-text" />
      </div>
      <div className="mt-1 flex justify-between text-[0.8125rem] text-fg-muted">
        <span>0h</span>
        <span>goal {formatDuration(goal)}</span>
      </div>
    </>
  )
}

function Synced({ note }: { note: string | null }) {
  if (!note) return null
  return (
    <div className="mt-2 flex items-center gap-1.5 text-sm text-fg-muted">
      <Icon name="clock" size={14} />
      {note}
    </div>
  )
}

/** Minutes past 10 PM for an ISO bedtime, on a 10 PM–6 AM track (0–480). */
function bedtimeOffset(iso: string): number | null {
  const m = /T(\d{2}):(\d{2})/.exec(iso)
  if (!m) return null
  const mins = Number(m[1]) * 60 + Number(m[2])
  const off = mins >= 12 * 60 ? mins - 22 * 60 : mins + 2 * 60
  return Math.max(0, Math.min(480, off))
}

export function SleepStats({ data, windowNights }: { data: SleepResponse; windowNights: Night[] }) {
  const goal = data.goal_minutes_per_night
  const a7 = averageHint(data.avg_asleep_minutes_7d, goal)
  const a28 = averageHint(data.avg_asleep_minutes_28d, goal, true)
  const debt = debtHint(data.sleep_debt_minutes_7d, goal)
  const cons = consistencyHint(data.bedtime_consistency_stddev_minutes_7d)
  const note7 = syncedNote(data.nights_counted_7d, data.window_7d)
  const note28 = syncedNote(data.nights_counted_28d, data.window_28d)
  const week = 7 * goal
  const bedtimes = windowNights.map((n) => n.main.time_to_bed).filter((b): b is string => !!b)

  return (
    <div className="grid gap-3.5 @[576px]:grid-cols-2 md:gap-4 @[770px]:grid-cols-4">
      <StatCard label="7-day average asleep" value={dur(data.avg_asleep_minutes_7d)} hint={a7.text} hintStatus={a7.status} accent="var(--c-sleep)">
        <GoalBar minutes={data.avg_asleep_minutes_7d} goal={goal} />
        <Synced note={note7} />
      </StatCard>
      <StatCard label="28-day average asleep" value={dur(data.avg_asleep_minutes_28d)} hint={a28.text} hintStatus={a28.status} accent="var(--c-sleep)">
        <GoalBar minutes={data.avg_asleep_minutes_28d} goal={goal} />
        <Synced note={note28} />
      </StatCard>
      <StatCard label="Sleep debt · 7 days" value={dur(data.sleep_debt_minutes_7d)} hint={debt.text} hintStatus={debt.status} accent="var(--warn)">
        <div
          className="relative h-2 rounded-full bg-track"
          role="img"
          aria-label={`Debt is ${Math.round(((data.sleep_debt_minutes_7d ?? 0) / week) * 100)} percent of a week of goal sleep`}
        >
          <Fill className="bg-warn" pct={Math.min(100, ((data.sleep_debt_minutes_7d ?? 0) / week) * 100)} />
        </div>
        <div className="mt-1 flex justify-between text-[0.8125rem] text-fg-muted">
          <span>0</span>
          <span>a week of goal sleep ({formatDuration(week)})</span>
        </div>
        <Synced note={note7} />
      </StatCard>
      <StatCard
        label="Bedtime consistency"
        value={data.bedtime_consistency_stddev_minutes_7d === null ? '—' : <>±<CountUp value={data.bedtime_consistency_stddev_minutes_7d} format={formatDuration} /></>}
        hint={cons.text}
        hintStatus={cons.status}
        accent="var(--c-sleep)"
      >
        <div
          className="relative h-2 rounded-full bg-track"
          role="img"
          aria-label={bedtimes.length ? `Recent bedtimes: ${bedtimes.map(formatClock).join(', ')}` : 'No recent bedtimes'}
        >
          {bedtimes.map((b, i) => {
            const off = bedtimeOffset(b)
            if (off === null) return null
            return (
              <span
                key={i}
                className="absolute -top-[3px] h-3.5 w-3.5 rounded-full border-2 border-surface bg-sleep"
                style={{ left: `calc(${(off / 480) * 100}% - 7px)` }}
              />
            )
          })}
        </div>
        <div className="mt-1 flex justify-between text-[0.8125rem] text-fg-muted">
          <span>10 PM</span>
          <span>bedtimes</span>
          <span>6 AM</span>
        </div>
        <Synced note={note7} />
      </StatCard>
    </div>
  )
}
