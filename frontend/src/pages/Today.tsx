import { useQuery } from '@tanstack/react-query'
import { JournalForm } from '../components/JournalForm'
import { Card, MetricRow, ProgressRing, SectionLabel, StatCard } from '../components/ui'
import { type RecoveryScore, type SummarySleep, fetchSummary } from '../lib/api'
import { vitalStatus } from '../lib/vitalStatus'

/* 0-100 component scores of the recovery score, not raw readings. */
const SUBSCORE_LABELS: Record<string, string> = {
  hrv: 'HRV score',
  resting_heart_rate: 'RHR score',
  sleep: 'Sleep score',
}

function formatNightDate(nightDate: string): string {
  return new Date(`${nightDate}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

function recoveryColor(score: number): string {
  if (score >= 70) return 'var(--color-status-green)'
  if (score >= 40) return 'var(--color-status-amber)'
  return 'var(--color-status-red)'
}

function RecoveryCard({ recovery }: { recovery: RecoveryScore | undefined }) {
  return (
    <Card>
      <SectionLabel>Recovery score</SectionLabel>
      {!recovery || recovery.status === 'insufficient_data' || recovery.score === null ? (
        <p className="rounded-lg border border-border-card bg-bg-page p-3 text-sm text-text-muted">
          Not enough data yet — keep syncing for a few more days to build a personal baseline.
        </p>
      ) : (
        <div className="flex items-center gap-4">
          <ProgressRing
            progress={recovery.score / 100}
            color={recoveryColor(recovery.score)}
            label={<span className="font-mono text-lg">{Math.round(recovery.score)}</span>}
          />
          <div className="space-y-1 text-xs text-text-muted">
            <div className="text-text-muted">Component scores (0–100)</div>
            {Object.entries(recovery.subscores).map(([key, value]) => (
              <div key={key}>
                {SUBSCORE_LABELS[key] ?? key}: <span className="font-mono text-text-secondary">{value !== null ? Math.round(value) : '—'}</span>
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
        <p className="mb-2 text-xs text-text-muted">
          Last night isn't synced yet. Showing the most recent night: {formatNightDate(latest.night_date)}.
        </p>
      )}
      {sleep ? (
        <div>
          <div className="font-mono text-2xl text-text-primary">{Math.round(sleep.duration_minutes)}<span className="ml-1 text-sm font-normal text-text-muted">min</span></div>
          <div className="mb-2 text-xs text-text-muted">
            {new Date(sleep.start_time).toLocaleTimeString()} – {new Date(sleep.end_time).toLocaleTimeString()}
          </div>
          <div>
            {Object.entries(sleep.stage_minutes).map(([stage, minutes]) => (
              <MetricRow key={stage} label={stage} status="muted" value={`${Math.round(minutes)} min`} />
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-text-muted">No sleep recorded in the past 7 days.</p>
      )}
    </Card>
  )
}

export function Today() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['summary'], queryFn: fetchSummary })

  return (
    <div className="space-y-6 p-8">
      {isLoading && <p className="text-sm text-text-muted">Loading today's data...</p>}
      {isError && <p className="text-sm text-status-red">Could not load today's data.</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Steps" value={data?.today_activity.steps ?? '—'} />
        <StatCard label="Active energy" value={data?.today_activity.active_energy_kcal ?? '—'} unit="kcal" />
        <StatCard label="Sleep" value={data?.last_night_sleep ? Math.round(data.last_night_sleep.duration_minutes) : '—'} unit="min" />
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
          status={vitalStatus(data?.anomaly_flags?.resting_heart_rate_bpm)}
          value={`${data?.vitals.resting_heart_rate_bpm?.latest ?? '—'} bpm`}
          badge={`7d ${data?.vitals.resting_heart_rate_bpm?.avg_7d ?? '—'}`}
        />
        <MetricRow
          label="Heart rate variability"
          status={vitalStatus(data?.anomaly_flags?.heart_rate_variability_ms)}
          value={`${data?.vitals.heart_rate_variability_ms?.latest ?? '—'} ms`}
          badge={`7d ${data?.vitals.heart_rate_variability_ms?.avg_7d ?? '—'}`}
        />
      </Card>

      <JournalForm />
    </div>
  )
}
