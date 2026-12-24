/* The selected night, beside the calendar on wide screens and below it on
   narrow ones. Sized to its content (backlog item 6): no stretching to the
   calendar's height. */

import { formatClock, formatDay } from '../../lib/dates'
import { formatDuration, formatSignedDuration } from '../../lib/duration'
import { growProps, useInnerMotion } from '../../lib/motion'
import { Icon } from '../icons'
import { Crossfade, CountUp } from '../Motion'
import { Card, SectionLabel, StatusPill } from '../ui'
import { BAND_CLASS, BAND_TEXT, bandOf } from './quality'
import type { Night } from './sleepModel'
import { STAGES, StageBar } from './StageBar'

function Compare({ label, minutes, max, color, i }: { label: string; minutes: number; max: number; color: string; i: number }) {
  const grow = growProps(useInnerMotion(), i, 'x')
  return (
    <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2.5 text-[0.9375rem]">
      <span>{label}</span>
      <div className="relative h-3.5 rounded-md bg-track">
        <i
          className={`absolute inset-y-0 left-0 rounded-md ${grow.className ?? ''}`}
          style={{ width: `${(minutes / max) * 100}%`, background: color, ...grow.style }}
        />
      </div>
      <b className="font-heading tabular-nums">
        <CountUp value={minutes} format={formatDuration} />
      </b>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card-sm bg-surface-2 px-3 py-2.5">
      <span className="block text-sm text-fg-muted">{label}</span>
      <span className="font-heading text-lg font-bold tabular-nums">{children}</span>
    </div>
  )
}

export function NightDetail({
  date,
  night,
  goal,
  todayKey,
  latestSynced,
}: {
  date: string | null
  night: Night | undefined
  goal: number
  todayKey: string
  latestSynced: string | null
}) {
  return (
    <Card as="article" aria-live="polite" className="flex-1">
      <Crossfade k={date}>
      <SectionLabel className="mb-0">Selected night</SectionLabel>
      {!date ? (
        <p className="mt-2 mb-0 text-fg-muted">Tap a night on the calendar to see it here.</p>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h2 className="font-heading text-2xl font-bold tabular-nums">{formatDay(date)}</h2>
            {night && <NightScore score={night.main.quality?.score} />}
          </div>
          {date === todayKey && !night ? (
            <div className="mt-2 grid gap-2">
              <StatusPill status="info" className="justify-self-start">
                In progress
              </StatusPill>
              <p className="m-0">Tonight's sleep hasn't happened yet. It appears here after you wake up and your tracker syncs.</p>
            </div>
          ) : !night ? (
            <div className="mt-2 grid gap-1.5">
              <p className="m-0">
                {latestSynced === null || date > latestSynced ? "This night hasn't synced yet." : 'No sleep was recorded for this night.'}
              </p>
              <p className="m-0 text-sm text-fg-muted">
                If you wore your tracker, open the Fitbit app to sync it, then refresh. Nights are filed under the date you woke up.
              </p>
            </div>
          ) : (
            <NightBody night={night} goal={goal} />
          )}
        </>
      )}
      </Crossfade>
    </Card>
  )
}

/** The night's score beside its date (backlog 33), so picking a night doesn't mean scrolling up. */
function NightScore({ score }: { score: number | null | undefined }) {
  const band = bandOf(score)
  if (score == null || !band) return null
  return (
    <span className="inline-flex items-center gap-2" data-testid="night-score">
      <span className="sr-only">Sleep score</span>
      <b className="font-heading text-2xl leading-none tabular-nums" style={{ color: BAND_TEXT[band] }}>
        {score}
      </b>
      <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${BAND_CLASS[band]}`}>{band}</span>
    </span>
  )
}

function NightBody({ night, goal }: { night: Night; goal: number }) {
  const s = night.main
  const inBed = s.time_in_bed_minutes ?? s.duration_minutes
  const asleep = s.asleep_minutes ?? s.duration_minutes
  const max = Math.max(inBed, goal)
  const delta = asleep - goal
  const awakenings = s.full_awakenings ?? s.interruptions ?? { count: 0, duration_minutes: 0 }
  const stageTotal = STAGES.reduce((n, st) => n + (s.stage_minutes[st.key] ?? 0), 0)
  return (
    <>
      <p className="mt-0.5 mb-0 text-[0.9375rem] text-fg-muted">
        Woke {formatClock(s.end_time)} ·{' '}
        <b className={delta >= 0 ? 'text-good-text' : 'text-fg'}>
          {delta >= 0 ? '✓ ' : ''}
          {formatSignedDuration(delta)}
        </b>{' '}
        asleep vs. {formatDuration(goal)} goal
      </p>
      <div className="mt-4 grid gap-3.5">
        <Compare label="In bed" minutes={inBed} max={max} color="var(--sleep-nap)" i={0} />
        <Compare label="Asleep" minutes={asleep} max={max} color="var(--c-sleep)" i={1} />
        <div className="grid grid-cols-2 gap-3">
          <Fact label="To bed">{s.time_to_bed ? formatClock(s.time_to_bed) : '—'}</Fact>
          <Fact label="Wake-ups over 5 min">
            {awakenings.count === 0 ? (
              'None'
            ) : (
              <>
                {awakenings.count}{' '}
                <span className="text-sm font-normal text-fg-muted">· {formatDuration(awakenings.duration_minutes)} awake</span>
              </>
            )}
          </Fact>
        </div>
        {stageTotal > 0 && (
          <div>
            <div className="mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Sleep stages</div>
            <StageBar session={s} />
            <div className="mt-2.5 grid max-w-[340px] gap-1.5 text-[0.9375rem]">
              {STAGES.map((st) => {
                const m = s.stage_minutes[st.key] ?? 0
                return (
                  <div key={st.key} className="grid grid-cols-[14px_1fr_auto_3.5ch] items-center gap-2">
                    <i aria-hidden="true" className="h-3 w-3 rounded-[3px]" style={{ background: st.color }} />
                    <span>{st.label}</span>
                    <b className="font-heading tabular-nums">{formatDuration(m)}</b>
                    <em className="text-right text-sm text-fg-muted not-italic tabular-nums">{Math.round((m / stageTotal) * 100)}%</em>
                  </div>
                )
              })}
            </div>
          </div>
        )}
        {night.naps.map((n) => (
          <p key={n.id} className="m-0 flex items-center gap-1.5 text-sm font-semibold text-sleep-text">
            <Icon name="sleep" size={16} />
            Plus a {formatDuration(n.duration_minutes)} nap at {formatClock(n.start_time)}.
          </p>
        ))}
      </div>
    </>
  )
}
