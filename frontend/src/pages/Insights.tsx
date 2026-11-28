import { useQuery } from '@tanstack/react-query'
import { PeriodComparison } from '../components/PeriodComparison'
import { Card, SectionLabel } from '../components/ui'
import { type JournalCorrelation, fetchInsights } from '../lib/api'

const FACTOR_LABELS: Record<string, string> = {
  caffeine: 'Caffeine',
  alcohol: 'Alcohol',
  late_meal: 'Late meal',
  stress: 'Stress',
  gym: 'Gym',
}

const METRIC_LABELS: Record<string, string> = {
  heart_rate_variability_ms: 'next-night HRV',
  resting_heart_rate_bpm: 'next-night resting heart rate',
}

function strengthLabel(r: number): string {
  const abs = Math.abs(r)
  if (abs >= 0.5) return 'strong'
  if (abs >= 0.3) return 'moderate'
  return 'weak'
}

function CorrelationRow({ correlation }: { correlation: JournalCorrelation }) {
  const factorLabel = FACTOR_LABELS[correlation.factor] ?? correlation.factor
  const metricLabel = METRIC_LABELS[correlation.metric] ?? correlation.metric

  if (!correlation.sufficient || correlation.r === null) {
    return (
      <div className="flex justify-between border-b border-border-card py-1.5 text-sm last:border-0">
        <span className="text-text-secondary">
          {factorLabel} → {metricLabel}
        </span>
        <span className="text-text-muted">not enough data yet (n={correlation.n})</span>
      </div>
    )
  }

  const direction = correlation.r > 0 ? 'higher' : 'lower'
  const colorClass = Math.abs(correlation.r) >= 0.3 ? 'text-status-amber' : 'text-text-muted'

  return (
    <div className="flex justify-between border-b border-border-card py-1.5 text-sm last:border-0">
      <span className="text-text-secondary">
        {factorLabel} → {metricLabel}
      </span>
      <span className={`font-mono ${colorClass}`}>
        {strengthLabel(correlation.r)} ({direction}), r={correlation.r.toFixed(2)}, n={correlation.n}
      </span>
    </div>
  )
}

function NotEnoughData({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-border-card bg-bg-page p-3 text-sm text-text-muted">{children}</p>
}

export function Insights() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['insights'], queryFn: fetchInsights })

  return (
    <div className="space-y-6 p-8">
      {isLoading && <p className="text-sm text-text-muted">Loading insights...</p>}
      {isError && <p className="text-sm text-status-red">Could not load insights.</p>}

      {data && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <SectionLabel>Training load vs. recovery</SectionLabel>
              {data.training_load.status === 'insufficient_data' ? (
                <NotEnoughData>Not enough data yet to compare training load against your recovery trend.</NotEnoughData>
              ) : (
                <div
                  className={`rounded-lg border p-3 text-sm ${
                    data.training_load.overreaching
                      ? 'border-status-red/40 bg-status-red-bg text-status-red'
                      : 'border-status-green/40 bg-status-green-bg text-status-green'
                  }`}
                >
                  Load is <strong>{data.training_load.load_trend}</strong>, recovery is{' '}
                  <strong>{data.training_load.recovery_trend}</strong>.{' '}
                  {data.training_load.overreaching
                    ? 'This looks like overreaching — consider easing up.'
                    : 'No overreaching pattern detected.'}
                </div>
              )}
            </Card>

            <Card>
              <SectionLabel>Sedentary pattern</SectionLabel>
              <div
                className={`rounded-lg border p-3 text-sm ${
                  data.sedentary.flagged
                    ? 'border-status-amber/40 bg-status-amber-bg text-status-amber'
                    : 'border-border-card bg-bg-page text-text-muted'
                }`}
              >
                {data.sedentary.current_streak_days === 0
                  ? 'No current sedentary streak.'
                  : `${data.sedentary.current_streak_days} day(s) in a row at or above ${data.sedentary.threshold_minutes} sedentary minutes.`}
                {data.sedentary.flagged && ' Worth a short walk break.'}
              </div>
            </Card>
          </div>

          <PeriodComparison />

          <Card>
            <SectionLabel>Journal correlations</SectionLabel>
            <p className="mb-2 text-xs text-text-muted">
              How lifestyle factors logged the day before relate to the next night's metrics. Withheld until enough
              entries accumulate, to avoid over-reading a handful of days.
            </p>
            <div>
              {data.journal_correlations.map((c) => (
                <CorrelationRow key={`${c.factor}-${c.metric}`} correlation={c} />
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  )
}
