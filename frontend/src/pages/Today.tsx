/* Today — Direction C "Field Notes" (reference: design/mockups/direction-c
   #today, Garden palette). Masthead, a data-generated story, then Recovery,
   Last night, the journal entry point, Steps (in progress) and the Health
   monitor. Missing data gets a real empty state, never an invented number. */

import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { CoachNotesCard } from '../components/today/CoachNotesCard'
import { WeeklyReadyLine } from '../components/insights/CoachViewCard'
import { referenceGoal } from '../components/goals/goalMeta'
import { HeartLoadTile } from '../components/heartload/HeartLoadTile'
import { RhythmAlertBanner } from '../components/RhythmAlerts'
import { GoalsStrip } from '../components/today/GoalsStrip'
import { JournalCard } from '../components/today/JournalCard'
import { HealthMonitor } from '../components/today/HealthMonitor'
import { LastNightCard } from '../components/today/LastNightCard'
import { groupNights } from '../components/sleep/sleepModel'
import { RecoveryCard } from '../components/today/RecoveryCard'
import { StepsCard } from '../components/today/StepsCard'
import { isoWeek } from '../components/today/isoWeek'
import { type Segment, type StoryInput, type VitalFlagInput, buildHeadline, buildLede } from '../components/today/story'
import { Masthead, StatusPill, StoryHeadline, StorySkeleton } from '../components/ui'
import { Skeleton } from '../components/Motion'
import { type AnomalyFlag, fetchGoals, fetchHeartLoad, fetchSleep, fetchSummary, fetchTrend } from '../lib/api'
import { formatDay, localDateKey, parseDateKey } from '../lib/dates'
import { nightMinutes } from '../components/sleep/sleepModel'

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
  const heartLoad = useQuery({ queryKey: ['heart-load', 8], queryFn: () => fetchHeartLoad(8) })

  const data = summary.data
  const hlWeeks = heartLoad.data?.weeks
  const thisWeek = hlWeeks && hlWeeks.length > 0 ? hlWeeks[hlWeeks.length - 1] : undefined
  const today = data?.date ?? localDateKey()
  const night = data?.last_night_sleep ?? data?.latest_sleep ?? null
  const sleepGoal = sleep.data?.goal_minutes_per_night ?? null
  // RN-07 (naps): today's naps (filed under today's date, not the main sleep), for one line on Last night.
  const todaysNaps = groupNights(sleep.data?.sessions ?? [])[today]?.naps ?? []
  const stepsGoal = referenceGoal(goals.data?.goals ?? [], 'steps')?.target ?? null
  const stepsToday = data?.today_activity.steps ?? null
  const rhr = data?.vitals.resting_heart_rate_bpm
  const hrv = data?.vitals.heart_rate_variability_ms
  const flags = data?.anomaly_flags

  const story: StoryInput = {
    recovery: data && data.recovery.status === 'ok' ? data.recovery : null,
    night: night
      ? { nightDate: night.night_date, asleepMinutes: nightMinutes(night), isLastNight: !!data?.last_night_sleep }
      : null,
    sleepGoalMinutes: sleepGoal,
    rhr: flagInput(flags?.resting_heart_rate_bpm),
    hrv: flagInput(flags?.heart_rate_variability_ms),
    stepsToday,
    rhythmAlert: !!data?.rhythm_alerts?.length,
  }
  const place = placeName()
  // The story reads the summary, the sleep goal and the steps goal, and the heart-load tile its week: show the page
  // once all four are in (or failed), so it lands at once instead of pushing the cards down.
  const ready = [summary, sleep, goals, heartLoad].every((q) => q.isFetched)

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

      {ready && <RhythmAlertBanner alerts={data?.rhythm_alerts} />}

      {!ready ? (
        <>
          <p className="sr-only" role="status">
            Loading today's notes…
          </p>
          <StorySkeleton />
          <div aria-hidden="true" className="grid grid-cols-1 gap-6 @[770px]:grid-cols-12">
            <Skeleton className="h-[420px] rounded-card @[770px]:col-span-5" />
            <Skeleton className="h-[420px] rounded-card @[770px]:col-span-7" />
          </div>
        </>
      ) : summary.isError ? (
        <p className="py-8 text-attention-text" role="alert">
          Could not load today's data. Check that the backend is running, then reload.
        </p>
      ) : (
        <StoryHeadline id="today-story" headline={render(buildHeadline(story))} lede={render(buildLede(story))} />
      )}

      {/* Wide screens: a narrow "numbers" column (Recovery, Steps) beside a wide
          "story" column (Last night, Journal). Cards keep their natural height; only the
          numbers column's last card stretches to end level. The Journal card never stretches,
          so an empty entry doesn't open up a big blank card. Health monitor spans the bottom. */}
      {ready && (
      <div className="grid grid-cols-1 gap-6">
        <div className="grid grid-cols-1 gap-6 @[770px]:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-6 @[770px]:col-span-5 [&>:last-child]:flex-1">
            <RecoveryCard
              loading={summary.isLoading}
              recovery={data?.recovery}
              hrvQuality={data?.hrv_quality}
              ctx={{
                sleepAsleepMinutes: night ? nightMinutes(night) : null,
                hrvLatest: hrv?.latest ?? null,
                rhrLatest: rhr?.latest ?? null,
                rhrFlagged: !!flags?.resting_heart_rate_bpm?.flagged,
                hrvFlagged: !!flags?.heart_rate_variability_ms?.flagged,
              }}
            />
            {thisWeek && <HeartLoadTile week={thisWeek} today={today} />}
            <StepsCard stepsToday={stepsToday} goal={stepsGoal} trend={steps.data} today={today} />
          </div>
          <div className="flex min-w-0 flex-col gap-6 @[770px]:col-span-7">
            <LastNightCard
              lastNight={data?.last_night_sleep ?? null}
              latest={data?.latest_sleep ?? null}
              goalMinutes={sleepGoal}
              today={today}
              naps={todaysNaps}
            />
            {/* Journal: the emotional centre. The shared CheckIn opens from this card. */}
            <JournalCard today={today} />
          </div>
        </div>
        {/* Coach notes: a full-width panel (notes, then the goals strip) between
            the top area and Health monitor (UX-02, option B). */}
        <CoachNotesCard
          footer={
            <>
              <WeeklyReadyLine />
              <GoalsStrip />
            </>
          }
        />
        <HealthMonitor vitals={data?.vitals} flags={flags} earlyWarning={data?.early_warning} />
      </div>
      )}
    </div>
  )
}
