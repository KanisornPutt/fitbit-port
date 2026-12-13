import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CoachInsightCard } from '../components/insights/CoachInsightCard'
import { WeekInReviewCard } from '../components/insights/WeekInReviewCard'
import { PeriodComparison } from '../components/PeriodComparison'
import { CorrelationsCard } from '../components/insights/Correlations'
import { SedentaryCard } from '../components/insights/SedentaryStrip'
import { NapsCard } from '../components/insights/NapsCard'
import { TrainingLoadCard } from '../components/insights/TrainingLoadCard'
import { Skeleton } from '../components/Motion'
import { EmptyState, Masthead, Note, StoryHeadline, StorySkeleton } from '../components/ui'
import { type InsightsResponse, fetchCoachNotes, fetchInsights } from '../lib/api'
import { plural } from '../lib/format'
import { vitalStatus } from '../lib/vitalStatus'

const VITAL_NOUNS: Record<string, string> = {
  resting_heart_rate_bpm: 'resting heart rate',
  heart_rate_variability_ms: 'HRV',
  oxygen_saturation_avg_pct: 'SpO2',
  respiratory_rate_breaths_per_min: 'breathing rate',
  skin_temp_nightly_celsius: 'skin temperature',
}

/** Data-generated headline + lede, most important finding first. */
function insightsStory(data: InsightsResponse): { headline: ReactNode; lede: ReactNode } {
  const { training_load: load, sedentary } = data
  const journalRows = data.journal_correlations.filter((c) => (c.source ?? 'journal') === 'journal')
  const entries = journalRows.reduce((m, c) => Math.max(m, c.n), 0)
  const anyReady = journalRows.some((c) => c.sufficient && c.r !== null)

  let headline: ReactNode
  if (load.status === 'insufficient_data') {
    headline = (
      <>
        Insights need <em>a little more history</em> before they can say much.
      </>
    )
  } else if (load.overreaching) {
    headline = (
      <>
        Load is rising while recovery falls: <em>a sign of overreaching</em>.
      </>
    )
  } else if (sedentary.flagged) {
    headline = (
      <>
        <em>{plural(sedentary.current_streak_days, 'day')} in a row</em> of mostly sitting. Time for a few walks.
      </>
    )
  } else if (load.load_trend === 'rising') {
    headline = (
      <>
        You're training more, and <em>recovery is keeping up</em>.
      </>
    )
  } else {
    headline = (
      <>
        Training load is {load.load_trend} and recovery is {load.recovery_trend}: <em>no sign of overreaching</em>.
      </>
    )
  }

  const parts: ReactNode[] = []
  if (!sedentary.flagged) parts.push(sedentary.current_streak_days === 0 ? 'No sitting streak right now.' : `${plural(sedentary.current_streak_days, 'day')} at or above the sitting line, not yet a streak.`)
  if (!anyReady)
    parts.push(`Journal findings unlock at ${data.thresholds.correlation_min_entries} entries (${entries} so far).`)
  return { headline, lede: parts.join(' ') }
}

export function Insights() {
  const { data, isLoading: insightsLoading, isError } = useQuery({ queryKey: ['insights'], queryFn: fetchInsights })
  // The coach's card sits above the cards: wait for its notes too, so the page lands at once
  // instead of the card growing and pushing everything down (same query as CoachInsightCard).
  const coachNotes = useQuery({ queryKey: ['coach', 'notes', 'insights'], queryFn: () => fetchCoachNotes(100) })
  // isFetched (not isLoading): stays true while the card refetches, so an error can't loop.
  const isLoading = insightsLoading || !coachNotes.isFetched
  const story = data ? insightsStory(data) : null
  const flaggedVitals = data
    ? Object.entries(data.anomaly_flags)
        .filter(([, f]) => vitalStatus(f) === 'red')
        .map(([k]) => VITAL_NOUNS[k] ?? k)
    : []

  return (
    <div>
      <Masthead kicker="Field notes · Insights" title="Insights" meta={<span>Patterns across the last two weeks</span>} />
      {story && !isLoading ? <StoryHeadline coachPage="insights" headline={story.headline} lede={story.lede} /> : isLoading && <StorySkeleton />}
      {/* After the story, so the story never pushes it down as it lands. */}
      {!isLoading && <WeekInReviewCard />}
      {!isLoading && <CoachInsightCard />}

      {isLoading && (
        <div className="grid gap-5 pt-6 @[704px]:grid-cols-2 @[704px]:gap-6">
          <p className="sr-only" role="status">
            Loading insights…
          </p>
          <Skeleton className="h-[320px] @[704px]:col-span-2" />
          <Skeleton className="h-[260px]" />
          <Skeleton className="h-[260px]" />
        </div>
      )}
      {isError && (
        <div className="pt-6">
          <EmptyState title="Couldn't load insights" icon="alert">
            The local server didn't answer. Check it's running, then reload.
          </EmptyState>
        </div>
      )}

      {data && !isLoading && (
        <div className="grid gap-5 @[704px]:grid-cols-2 @[704px]:items-start @[704px]:gap-6">
          {flaggedVitals.length > 0 && (
            <div className="@[704px]:col-span-2">
              <Note icon="alert">
                <span>
                  Vitals: <b className="text-fg">{flaggedVitals.join(', ')}</b> {flaggedVitals.length === 1 ? 'is' : 'are'} outside the usual range.{' '}
                  <Link to="/vitals" className="inline-flex min-h-11 items-center font-semibold text-main-text underline underline-offset-2">
                    See Vitals
                  </Link>
                </span>
              </Note>
            </div>
          )}
          <TrainingLoadCard load={data.training_load} windowDays={data.thresholds.training_lookback_days} />
          {/* Like Today: two columns that stack their own cards (no shared rows, so no gaps).
              Cards keep their natural height (no stretching). */}
          <div className="grid gap-5 @[704px]:col-span-2 @[704px]:grid-cols-2 @[704px]:items-start @[704px]:gap-6">
            <div className="flex min-w-0 flex-col gap-5 @[704px]:gap-6">
              <SedentaryCard sedentary={data.sedentary} minStreak={data.thresholds.sedentary_min_streak_days} />
              <NapsCard naps={data.naps} />
            </div>
            <div className="flex min-w-0 flex-col gap-5 @[704px]:gap-6">
              <PeriodComparison />
            </div>
          </div>
          <CorrelationsCard
            correlations={data.journal_correlations}
            minEntries={data.thresholds.correlation_min_entries}
            minPerGroup={data.thresholds.correlation_min_per_group}
          />
        </div>
      )}
    </div>
  )
}
