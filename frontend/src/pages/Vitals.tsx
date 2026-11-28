import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, SectionLabel, StatusBadge } from '../components/ui'
import { type AnomalyFlag, type MetricSummary, fetchVitals } from '../lib/api'

const METRIC_LABELS: Record<string, string> = {
  heart_rate_variability_ms: 'HRV (ms)',
  resting_heart_rate_bpm: 'Resting heart rate (bpm)',
  oxygen_saturation_avg_pct: 'SpO2 (%)',
  respiratory_rate_breaths_per_min: 'Breathing rate (breaths/min)',
  skin_temp_nightly_celsius: 'Skin temperature (°C)',
}

function AnomalyBadge({ flag }: { flag: AnomalyFlag | undefined }) {
  if (!flag) return null
  if (flag.status === 'insufficient_baseline') {
    return <span className="text-xs text-text-muted">baseline building…</span>
  }
  if (flag.flagged) {
    return (
      <StatusBadge status="red">
        anomaly: {flag.consecutive_count} night{flag.consecutive_count === 1 ? '' : 's'}
      </StatusBadge>
    )
  }
  return <StatusBadge status="green">within range</StatusBadge>
}

function VitalChart({ label, data, flag }: { label: string; data: MetricSummary; flag: AnomalyFlag | undefined }) {
  const borderClass = flag?.flagged ? 'border-status-red/50' : 'border-border-card'
  return (
    <Card className={borderClass}>
      <div className="mb-1 flex items-baseline justify-between">
        <SectionLabel>{label}</SectionLabel>
        <span className="font-mono text-xs text-text-muted">
          7d {data.avg_7d ?? '—'} · 28d {data.avg_28d ?? '—'}
        </span>
      </div>
      <div className="mb-1">
        <AnomalyBadge flag={flag} />
      </div>
      {data.points.length === 0 ? (
        <p className="text-xs text-text-muted">No data synced yet.</p>
      ) : (
        <ResponsiveContainer width="100%" height={120}>
          <LineChart data={data.points}>
            <XAxis dataKey="date" tick={false} />
            <YAxis domain={['auto', 'auto']} width={40} tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} />
            <Tooltip contentStyle={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-card)', color: 'var(--color-text-primary)' }} />
            <Line
              type="monotone"
              dataKey="value"
              stroke={flag?.flagged ? 'var(--color-status-red)' : 'var(--color-accent)'}
              dot={false}
              strokeWidth={2}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </Card>
  )
}

export function Vitals() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['vitals'], queryFn: () => fetchVitals(28) })

  return (
    <div className="space-y-4 p-8">
      <p className="text-sm text-text-muted">7/28-day lines, with anomaly flags vs. your personal baseline.</p>

      {isLoading && <p className="text-sm text-text-muted">Loading vitals...</p>}
      {isError && <p className="text-sm text-status-red">Could not load vitals.</p>}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          {Object.entries(data.metrics).map(([metric, metricData]) => (
            <VitalChart
              key={metric}
              label={METRIC_LABELS[metric] ?? metric}
              data={metricData}
              flag={data.anomaly_flags[metric]}
            />
          ))}
        </div>
      )}
    </div>
  )
}
