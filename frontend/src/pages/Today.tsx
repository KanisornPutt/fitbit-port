/* Today — Direction C "Field Notes" (reference: design-directions/direction-c
   #today, Garden palette). Masthead, a data-generated story, then Recovery,
   Last night, the journal entry point, Steps (in progress) and the Health
   monitor. Missing data gets a real empty state, never an invented number. */

import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { JournalForm } from '../components/JournalForm'
import { HealthMonitor } from '../components/today/HealthMonitor'
import { LastNightCard } from '../components/today/LastNightCard'
import { RecoveryCard } from '../components/today/RecoveryCard'
import { StepsCard } from '../components/today/StepsCard'
import { isoWeek } from '../components/today/isoWeek'
import { type Segment, type StoryInput, type VitalFlagInput, buildHeadline, buildLede } from '../components/today/story'
import { Masthead, StatusPill, StoryHeadline } from '../components/ui'
import { type AnomalyFlag, fetchGoals, fetchSleep, fetchSummary, fetchTrend } from '../lib/api'
import { formatDay, localDateKey, parseDateKey } from '../lib/dates'

function placeName(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    const city = tz?.split('/').at(-1)
    return city ? city.replace(/_/g, ' ') : null
  } catch {
    return null
  }
}

function render(segs: Segment[]): ReactNode {
  return segs.map((s, i) =>
    typeof s === 'string' ? s : 'em' in s ? <em key={i}>{s.em}</em> : <b key={i} className="tabular-nums">{s.b}</b>,
  )
}

function flagInput(flag: AnomalyFlag | undefined): VitalFlagInput | null {
  if (!flag || flag.status === 'insufficient_baseline') return null
  return { flagged: flag.flagged, consecutive: flag.consecutive_count, z: flag.latest_z }
}

export function Today() {
  const summary = useQuery({ queryKey: ['summary'], queryFn: fetchSummary })
  const sleep = useQuery({ queryKey: ['sleep', 7], queryFn: () => fetchSleep(7) })
  const goals = useQuery({ queryKey: ['goals'], queryFn: fetchGoals })
  const steps = useQuery({ queryKey: ['trend', 'steps', 7], queryFn: () => fetchTrend('steps', 7) })

  const data = summary.data
  const today = data?.date ?? localDateKey()
  const night = data?.last_night_sleep ?? data?.latest_sleep ?? null
  const detail = night ? sleep.data?.sessions.find((s) => s.id === night.id) : undefined
  const sleepGoal = sleep.data?.goal_minutes_per_night ?? null
  const stepsGoal = goals.data?.goals.find((g) => g.metric === 'steps')?.target ?? null
  const stepsToday = data?.today_activity.steps ?? null
  const rhr = data?.vitals.resting_heart_rate_bpm
  const hrv = data?.vitals.heart_rate_variability_ms
  const flags = data?.anomaly_flags

  const story: StoryInput = {
    recovery: data && data.recovery.status === 'ok' ? data.recovery : null,
    night: night
      ? { nightDate: night.night_date, inBedMinutes: night.duration_minutes, isLastNight: !!data?.last_night_sleep }
      : null,
    sleepGoalMinutes: sleepGoal,
    rhr: flagInput(flags?.resting_heart_rate_bpm),
    hrv: flagInput(flags?.heart_rate_variability_ms),
    stepsToday,
  }
  const place = placeName()

  return (
    <div>
      <Masthead
        kicker="Field notes · Today"
        title={<span className="tabular-nums">{formatDay(today)}</span>}
        meta={
          <>
            <StatusPill status="info">Day in progress</StatusPill>
            <span>
              Week {isoWeek(parseDateKey(today))}
              {place ? ` · ${place}` : ''}
            </span>
          </>
        }
      />

      {summary.isLoading ? (
        <p className="py-8 text-fg-muted" role="status">
          Loading today's notes…
        </p>
      ) : summary.isError ? (
        <p className="py-8 text-attention-text" role="alert">
          Could not load today's data. Check that the backend is running, then reload.
        </p>
      ) : (
        <StoryHeadline id="today-story" headline={render(buildHeadline(story))} lede={render(buildLede(story))} />
      )}

      <div className="grid grid-cols-1 items-start gap-6 min-[1100px]:grid-cols-12">
        <div className="min-w-0 min-[1100px]:col-span-5">
          <RecoveryCard
            loading={summary.isLoading}
            recovery={data?.recovery}
            ctx={{
              sleepInBedMinutes: night?.duration_minutes ?? null,
              hrvLatest: hrv?.latest ?? null,
              rhrLatest: rhr?.latest ?? null,
              rhrFlagged: !!flags?.resting_heart_rate_bpm?.flagged,
              hrvFlagged: !!flags?.heart_rate_variability_ms?.flagged,
            }}
          />
        </div>
        <div className="min-w-0 min-[1100px]:col-span-7">
          <LastNightCard
            lastNight={data?.last_night_sleep ?? null}
            latest={data?.latest_sleep ?? null}
            detail={detail}
            goalMinutes={sleepGoal}
            today={today}
          />
        </div>

        {/* Journal: the emotional centre. JournalForm is kept as-is (Journal is on hold). */}
        <section
          aria-labelledby="j-h"
          className="fp-transition min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card min-[1100px]:col-span-7"
        >
          <div className="border-b border-border bg-[linear-gradient(180deg,var(--main-tint),var(--surface))] px-[18px] pt-5 pb-3.5 md:px-7 md:pt-[26px] md:pb-[18px]">
            <div className="text-sm font-semibold tracking-[0.09em] text-main-text uppercase">
              Today's entry · <span className="tabular-nums">{formatDay(today)}</span>
            </div>
            <h2 id="j-h" className="mt-1.5 font-heading text-[clamp(1.5rem,1.2rem+1vw,2rem)] leading-tight font-bold">
              How did today feel?
            </h2>
            <p className="mt-1.5 mb-0 text-fg-muted">A minute of noticing. It helps link how you feel to how you sleep.</p>
          </div>
          <div className="p-2 md:p-3 [&>div]:border-0 [&>div]:shadow-none">
            <JournalForm />
          </div>
        </section>

        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] items-start gap-6 min-[1100px]:col-span-5 min-[1100px]:grid-cols-1">
          <StepsCard stepsToday={stepsToday} goal={stepsGoal} trend={steps.data} today={today} />
          <HealthMonitor vitals={data?.vitals} flags={flags} />
        </div>
      </div>
    </div>
  )
}
