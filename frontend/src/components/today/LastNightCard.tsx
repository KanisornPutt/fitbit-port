/* "Last night, at a glance": time in bed, asleep, to bed, vs. the sleep goal,
   and a stage bar placed on a clock axis with the goal drawn as a ghost.
   When last night hasn't synced, it shows the latest synced night and says so. */

import { CountUp } from '../Motion'
import { growProps, useInnerMotion } from '../../lib/motion'
import type { SleepSummary, SummarySleep } from '../../lib/api'
import { formatClock, formatDay, formatWeekday, parseDateKey } from '../../lib/dates'
import { nightMinutes } from '../sleep/sleepModel'
import { STAGES, minutesFrom } from './sleepAxis'
import { formatDuration } from '../../lib/duration'
import { Card, CardHead, CardTitleLink, EmptyState, LegendItem, Note, StatusPill } from '../ui'
import { Icon } from '../icons'
import { makePin } from '../../lib/pins'
import { SleepTimeline } from '../sleep/SleepTimeline'
import { ScoreDial } from '../sleep/ScoreDial'
import { BAND_CLASS, mostLostLine } from '../sleep/quality'

function clockLabel(minutes: number): string {
  const h = (((Math.round(minutes / 60) % 24) + 24) % 24)
  if (h === 0) return '12 AM'
  if (h === 12) return '12 PM'
  return `${h % 12} ${h < 12 ? 'AM' : 'PM'}`
}

function clockFromMinutes(minutes: number): string {
  const total = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(total / 60)
  return `${h % 12 || 12}:${String(total % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

function StageTimeline({ night, goal }: { night: SummarySleep; goal: number | null }) {
  const start = minutesFrom(night.night_date, night.start_time)
  const end = minutesFrom(night.night_date, night.end_time)
  const ghostStart = goal ? end - goal : start
  const axisStart = Math.min(-240, Math.floor(Math.min(start, ghostStart) / 120) * 120)
  const axisEnd = Math.max(600, Math.ceil(end / 120) * 120)
  const span = axisEnd - axisStart
  const pct = (m: number) => `${((m - axisStart) / span) * 100}%`
  const ticks: number[] = []
  for (let t = axisStart; t <= axisEnd; t += 120) ticks.push(t)
  const total = Object.values(night.stage_minutes).reduce((a, b) => a + b, 0) || night.duration_minutes
  const asleep = nightMinutes(night)
  const short = goal !== null && asleep < goal
  const grow = growProps(useInnerMotion(), 0, 'x')
  const label = `${formatDay(night.night_date)}: in bed ${formatClock(night.start_time)} to ${formatClock(night.end_time)}, ${formatDuration(asleep)} asleep${goal ? `, against a ${formatDuration(goal)} goal` : ''}`

  return (
    <figure className="m-0" role="img" aria-label={label}>
      <div className="relative h-[92px]">
        {/* hour grid */}
        {ticks.map((t, i) => (
          <span key={t} aria-hidden="true" className={i % 2 ? 'hidden sm:block' : ''}>
            <span className="absolute top-[26px] h-[38px] w-px bg-border" style={{ left: pct(t) }} />
            <span
              className="absolute top-[70px] text-xs whitespace-nowrap text-fg-muted tabular-nums"
              style={{
                left: pct(t),
                transform: i === 0 ? 'none' : i === ticks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)',
              }}
            >
              {clockLabel(t)}
            </span>
          </span>
        ))}
        {/* goal ghost */}
        {goal && (
          <>
            <span
              aria-hidden="true"
              className="absolute top-[24px] h-[42px] rounded-[9px] border-[1.5px] border-dashed border-ink-text bg-main-tint"
              style={{ left: pct(ghostStart), width: `${(goal / span) * 100}%` }}
            />
            <span
              className="absolute top-0 text-sm font-semibold whitespace-nowrap text-ink-text"
              style={{
                left: pct(ghostStart),
                // Slide the label left in proportion to where it sits, so it never runs past either edge.
                transform: `translateX(-${Math.min(100, Math.max(0, ((ghostStart - axisStart) / span) * 100))}%)`,
              }}
            >
              goal {formatDuration(goal)} → bed by {clockFromMinutes(ghostStart)}
            </span>
          </>
        )}
        {/* stages, in proportion (not in time order) */}
        <span
          className={`absolute top-[30px] flex h-[30px] overflow-hidden rounded-md outline-2 outline-surface ${grow.className ?? ''}`}
          style={{ left: pct(start), width: `${((end - start) / span) * 100}%`, ...grow.style }}
        >
          {STAGES.map((s) => {
            const m = night.stage_minutes[s.key] ?? 0
            return m > 0 ? (
              <i key={s.key} className="h-full border-r-[1.5px] border-surface last:border-0" style={{ width: `${(m / total) * 100}%`, background: s.color }} />
            ) : null
          })}
        </span>
        {short && goal && (
          <span
            className="absolute top-[36px] hidden -translate-x-full pr-1.5 text-sm font-semibold whitespace-nowrap text-warn-text sm:block"
            style={{ left: pct(start) }}
          >
            {formatDuration(goal - asleep)} short
          </span>
        )}
        {end - axisStart < span * 0.85 && (
          <span className="absolute top-[36px] hidden pl-1.5 text-sm font-semibold whitespace-nowrap text-fg sm:block" style={{ left: pct(end) }}>
            woke {formatClock(night.end_time).replace(/ [AP]M$/, '')}
          </span>
        )}
      </div>
    </figure>
  )
}

function Kv({ label, children, big }: { label: string; children: React.ReactNode; big?: boolean }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-sm text-fg-muted">{label}</span>
      {big ? (
        <span className="font-heading text-[2.5rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums sm:text-[3rem]">{children}</span>
      ) : (
        <b className="font-heading text-xl font-bold tabular-nums">{children}</b>
      )}
    </div>
  )
}

/** RN-07 (naps): "Plus a 22m nap at 2:10 PM", or "Plus 2 naps, 1h 5m in all"; null without naps. */
export function napLine(naps: SleepSummary[]): string | null {
  if (!naps.length) return null
  if (naps.length === 1) return `Plus a ${formatDuration(naps[0].duration_minutes)} nap at ${formatClock(naps[0].start_time)}.`
  const total = naps.reduce((n, s) => n + s.duration_minutes, 0)
  return `Plus ${naps.length} naps, ${formatDuration(total)} in all.`
}

export function LastNightCard({
  lastNight,
  latest,
  goalMinutes,
  today,
  naps = [],
}: {
  lastNight: SummarySleep | null
  latest: SummarySleep | null
  goalMinutes: number | null
  /** Today's date key (YYYY-MM-DD), for the "hasn't synced" note. */
  today: string
  /** Naps since last night's wake-up (today's date, not the main sleep): one muted line, no detail (D-N3). */
  naps?: SleepSummary[]
}) {
  const night = lastNight ?? latest
  const yesterday = new Date(parseDateKey(today).getTime() - 864e5)
  const delta = night && goalMinutes ? nightMinutes(night) - goalMinutes : null
  const quality = night?.quality && night.quality.score != null ? night.quality : null
  const lost = quality ? mostLostLine(quality) : null

  return (
    <Card as="article" aria-labelledby="night-h">
      <CardHead
        id="night-h"
        title={<CardTitleLink to="/sleep" page="Sleep" testId="night-title">Last night, at a glance</CardTitleLink>}
        ask={
          night
            ? makePin(
                `Last night · ${formatDuration(nightMinutes(night))} asleep`,
                {
                  night: night.night_date,
                  time_in_bed: formatDuration(night.time_in_bed_minutes ?? night.duration_minutes),
                  asleep: formatDuration(nightMinutes(night)),
                  to_bed: formatClock(night.time_to_bed ?? night.start_time),
                  woke: formatClock(night.end_time),
                  goal: goalMinutes ? formatDuration(goalMinutes) : null,
                  deep: night.stage_minutes.DEEP ? formatDuration(night.stage_minutes.DEEP) : null,
                  rem: night.stage_minutes.REM ? formatDuration(night.stage_minutes.REM) : null,
                  light: night.stage_minutes.LIGHT ? formatDuration(night.stage_minutes.LIGHT) : null,
                  awake: night.stage_minutes.AWAKE ? formatDuration(night.stage_minutes.AWAKE) : null,
                  sleep_score: night.quality?.score ?? null,
                  sleep_band: night.quality?.band ?? null,
                },
                { metric: 'sleep', range: night.night_date },
              )
            : undefined
        }
        aside={
          night && (
            <StatusPill status="neutral">
              {lastNight ? 'Last night' : 'Latest synced night'} · {formatDay(night.night_date)}
            </StatusPill>
          )
        }
      />
      {!night ? (
        <EmptyState title="No sleep recorded in the past 7 days">
          Sleep appears here after your tracker syncs a night. Wear it to bed and sync in the morning.
        </EmptyState>
      ) : (
        <>
          {/* The dial sits in the figures row at about their height, so the score adds one
              line to the card and Today keeps its staggered columns. */}
          <div>
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-x-7 gap-y-3">
                {quality && <ScoreDial quality={quality} size={112} stroke={11} showOutOf={false} />}
                <Kv label="Asleep" big>
                  <CountUp value={nightMinutes(night)} format={(n) => formatDuration(Math.round(n))} />
                </Kv>
                <Kv label="In bed">{formatDuration(night.time_in_bed_minutes ?? night.duration_minutes)}</Kv>
                <Kv label="To bed">{formatClock(night.time_to_bed ?? night.start_time)}</Kv>
                {!(quality && lost) && delta !== null && goalMinutes && (
                  <div className="grid gap-0.5">
                    <span className="text-sm text-fg-muted">vs. {formatDuration(goalMinutes)} goal</span>
                    <b className={`flex items-center gap-1 font-heading text-xl font-bold tabular-nums ${delta < 0 ? 'text-warn-text' : 'text-good-text'}`}>
                      <Icon name={delta < 0 ? 'down' : 'check'} size={16} />
                      {delta < 0 ? `${formatDuration(-delta)} short` : delta === 0 ? 'on goal' : `${formatDuration(delta)} over`}
                    </b>
                  </div>
                )}
              </div>
              {quality && lost && (
                <p className="mt-0 mb-3.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[0.9375rem]" data-testid="last-night-score">
                  {quality.band && (
                    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-semibold ${BAND_CLASS[quality.band]}`}>{quality.band} night</span>
                  )}
                  {delta !== null && goalMinutes && (
                    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${delta < 0 ? 'text-warn-text' : 'text-good-text'}`}>
                      <Icon name={delta < 0 ? 'down' : 'check'} size={14} />
                      {delta < 0 ? `${formatDuration(-delta)} short of ${formatDuration(goalMinutes)}` : delta === 0 ? `on the ${formatDuration(goalMinutes)} goal` : `${formatDuration(delta)} over ${formatDuration(goalMinutes)}`}
                      <span aria-hidden="true" className="ml-1 text-fg-muted">·</span>
                    </span>
                  )}
                  <span>
                    {lost.lead}
                    {lost.parts.map((p, i) => (
                      <span key={p.key}>
                        {i > 0 && ', and '}
                        <b>{p.label}</b>
                      </span>
                    ))}
                    {lost.parts.length > 0 && '.'}
                  </span>
                </p>
              )}
            </div>
          </div>
          <StageTimeline night={night} goal={goalMinutes} />
          <div className="mt-2.5 flex flex-wrap gap-x-[18px] gap-y-1.5 text-sm">
            {STAGES.filter((s) => (night.stage_minutes[s.key] ?? 0) > 0).map((s) => (
              <LegendItem key={s.key} color={s.color}>
                {s.label} <span className="text-fg-muted tabular-nums">{formatDuration(night.stage_minutes[s.key])}</span>
              </LegendItem>
            ))}
          </div>
          <div className="mt-4">
            <div className="mb-1.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Through the night</div>
            <SleepTimeline segments={night.segments} />
          </div>
          {lastNight && napLine(naps) && (
            <p className="m-0 mt-3 text-sm text-fg-muted" data-testid="last-night-naps">
              {napLine(naps)}
            </p>
          )}
          {!lastNight && (
            <div className="mt-3">
              <Note>
                Last night's sleep ({formatWeekday(yesterday)} → {formatWeekday(today)}) hasn't synced yet. It'll appear here once your tracker syncs.
              </Note>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
