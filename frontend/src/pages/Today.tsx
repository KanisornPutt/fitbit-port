import { useQuery } from '@tanstack/react-query'
import { JournalForm } from '../components/JournalForm'
import { Card, EmptyState, Masthead, MetricRow, ProgressRing, SectionLabel, StatCard } from '../components/ui'
import { type RecoveryScore, type SummarySleep, fetchSummary } from '../lib/api'
import { formatClock, formatDay } from '../lib/dates'
import { formatDuration } from '../lib/duration'
import { formatNumber } from '../lib/format'
import { vitalStatus } from '../lib/vitalStatus'

/* 0-100 component scores of the recovery score, not raw readings. */
const SUBSCORE_LABELS: Record<string, string> = {
  hrv: 'HRV score',
  resting_heart_rate: 'RHR score',
  sleep: 'Sleep score',
}

/* Words for the anomaly status: colour is never the only signal. */
const VITAL_WORDS = { green: 'Within usual', red: 'Outside usual', muted: 'Baseline building' } as const

function recoveryColor(score: number): string {
  if (score >= 70) return 'var(--good)'
  if (score >= 40) return 'var(--warn)'
  return 'var(--attention)'
}

function RecoveryCard({ recovery }: { recovery: RecoveryScore | undefined }) {
  return (
    <Card>
      <SectionLabel>Recovery score</SectionLabel>
      {!recovery || recovery.status === 'insufficient_data' || recovery.score === null ? (
        <EmptyState title="Not enough data yet">
          Keep syncing for a few more days to build a personal baseline.
        </EmptyState>
      ) : (
        <div className="flex items-center gap-4">
          <ProgressRing
            progress={recovery.score / 100}
            color={recoveryColor(recovery.score)}
            label={<span className="font-heading text-lg">{Math.round(recovery.score)}</span>}
          />
          <div className="space-y-1 text-sm text-fg-muted">
            <div className="text-fg-muted">Component scores (0–100)</div>
            {Object.entries(recovery.subscores).map(([key, value]) => (
              <div key={key}>
                {SUBSCORE_LABELS[key] ?? key}: <span className="font-heading text-fg">{value !== null ? Math.round(value) : '—'}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}

export function SleepCard({ lastNight, latest }: { lastNight: SummarySleep | null; latest: SummarySleep | null }) {
  const sleep = lastNight ?? latest
  return (
    <Card>
      <SectionLabel>Last night's sleep</SectionLabel>
      {!lastNight && latest && (
        <p className="mb-2 text-sm text-fg-muted">
          Last night isn't synced yet. Showing the most recent night: {formatDay(latest.night_date)}.
        </p>
      )}
      {sleep ? (
        <div>
          <div className="font-heading text-2xl text-fg">{formatDuration(sleep.duration_minutes)}</div>
          <div className="mb-2 text-sm text-fg-muted">
            {formatClock(sleep.start_time)} – {formatClock(sleep.end_time)}
          </div>
          <div>
            {Object.entries(sleep.stage_minutes).map(([stage, minutes]) => (
              <MetricRow key={stage} label={stage} status="muted" value={formatDuration(minutes)} />
            ))}
          </div>
        </div>
      ) : (
        <EmptyState title="No sleep recorded in the past 7 days" />
      )}
    </Card>
  )
}

export function Today() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['summary'], queryFn: fetchSummary })

  return (
    <div className="space-y-6">
      <Masthead kicker="Field notes · Today" title={formatDay(new Date())} />
      {isLoading && <p className="text-sm text-fg-muted">Loading today's data...</p>}
      {isError && <p className="text-sm text-attention-text">Could not load today's data.</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Steps" value={formatNumber(data?.today_activity.steps)} />
        <StatCard label="Active energy" value={formatNumber(data?.today_activity.active_energy_kcal)} unit="kcal" />
        <StatCard label="Sleep" value={data?.last_night_sleep ? formatDuration(data.last_night_sleep.duration_minutes) : '—'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Recovery card always renders (even before `data` resolves) so the
            "Recovery score" heading stays a stable, non-flaky test target. */}
        <RecoveryCard recovery={data?.recovery} />
        <SleepCard lastNight={data?.last_night_sleep ?? null} latest={data?.latest_sleep ?? null} />
      </div>

      <Card>
        <SectionLabel>Health monitor</SectionLabel>
        <MetricRow
          label="Resting heart rate"
          swatch="var(--c-heart)"
          value={`${formatNumber(data?.vitals.resting_heart_rate_bpm?.latest)} bpm`}
          status={vitalStatus(data?.anomaly_flags?.resting_heart_rate_bpm)}
          statusLabel={VITAL_WORDS[vitalStatus(data?.anomaly_flags?.resting_heart_rate_bpm)]}
          hint={`7-day avg ${formatNumber(data?.vitals.resting_heart_rate_bpm?.avg_7d)} bpm`}
        />
        <MetricRow
          label="Heart rate variability"
          swatch="var(--c-hrv)"
          value={`${formatNumber(data?.vitals.heart_rate_variability_ms?.latest)} ms`}
          status={vitalStatus(data?.anomaly_flags?.heart_rate_variability_ms)}
          statusLabel={VITAL_WORDS[vitalStatus(data?.anomaly_flags?.heart_rate_variability_ms)]}
          hint={`7-day avg ${formatNumber(data?.vitals.heart_rate_variability_ms?.avg_7d)} ms`}
        />
      </Card>

      <JournalForm />
    </div>
  )
}
