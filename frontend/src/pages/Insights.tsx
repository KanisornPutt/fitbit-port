import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CoachViewCard } from '../components/insights/CoachViewCard'
import { useWeekly } from '../components/weekly/useWeekly'
import { PeriodComparison } from '../components/PeriodComparison'
import { CorrelationsCard } from '../components/insights/Correlations'
import { SedentaryCard } from '../components/insights/SedentaryStrip'
import { NapsCard } from '../components/insights/NapsCard'
import { TrainingLoadCard } from '../components/insights/TrainingLoadCard'
import { STATUS_INFO } from '../components/heartload/heartLoadModel'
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
  const { sedentary } = data
  const weeks = data.training_load.weeks
  const current = weeks[weeks.length - 1]
  const journalRows = data.journal_correlations.filter((c) => (c.source ?? 'journal') === 'journal')
  const entries = journalRows.reduce((m, c) => Math.max(m, c.n), 0)
  const anyReady = journalRows.some((c) => c.sufficient && c.r !== null)
  const kind = current?.finding?.kind

  let headline: ReactNode
  if (!current || current.pct === null) {
    headline = (
      <>
        Insights need <em>a little more history</em> before they can say much.
      </>
    )
  } else if (kind === 'spike_recovery_dropping') {
    headline = (
      <>
        Load is well above your usual while recovery drops: <em>a risk of overdoing it</em>.
      </>
    )
  } else if (sedentary.flagged) {
    headline = (
      <>
        <em>{plural(sedentary.current_streak_days, 'day')} in a row</em> of mostly sitting. Time for a few walks.
      </>
    )
  } else if (kind === 'high_recovering_well') {
    headline = (
      <>
        You're training more than usual, and <em>recovery is keeping up</em>.
      </>
    )
  } else if (kind === 'below_usual_3_weeks') {
    headline = (
      <>
        Heart load has been <em>below your usual for 3 weeks</em>.
      </>
    )
  } else {
    headline = (
      <>
        Heart load is {Math.round(current.pct)}% of your usual week: <em>{current.status ? STATUS_INFO[current.status].label.toLowerCase() : 'on track'}</em>.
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
  // instead of the card growing and pushing everything down (same queries as CoachViewCard).
  const coachNotes = useQuery({ queryKey: ['coach', 'notes', 'insights'], queryFn: () => fetchCoachNotes(100) })
  const weekly = useWeekly()
  // isFetched (not isLoading): stays true while the card refetches, so an error can't loop.
  const isLoading = insightsLoading || !coachNotes.isFetched || !weekly.isFetched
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
      {!isLoading && <CoachViewCard />}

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
          <TrainingLoadCard load={data.training_load} normal={data.recovery?.scale?.centre ?? 70} />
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
