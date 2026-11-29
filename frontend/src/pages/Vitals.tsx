import { useQuery } from '@tanstack/react-query'
import { TrendChart } from '../components/Chart'
import type { MetricKey } from '../lib/chart'
import { Card, EmptyState, Masthead, SectionLabel, StatusPill } from '../components/ui'
import { type AnomalyFlag, type MetricSummary, fetchVitals } from '../lib/api'
import { formatNumber, plural } from '../lib/format'

const METRICS: Record<string, { label: string; unit: string; metric: MetricKey; digits: number }> = {
  heart_rate_variability_ms: { label: 'Heart rate variability', unit: 'ms', metric: 'hrv', digits: 0 },
  resting_heart_rate_bpm: { label: 'Resting heart rate', unit: 'bpm', metric: 'heart', digits: 0 },
  oxygen_saturation_avg_pct: { label: 'SpO2', unit: '%', metric: 'main', digits: 1 },
  respiratory_rate_breaths_per_min: { label: 'Breathing rate', unit: 'breaths/min', metric: 'main', digits: 1 },
  skin_temp_nightly_celsius: { label: 'Skin temperature', unit: '°C', metric: 'main', digits: 1 },
}

function AnomalyBadge({ flag }: { flag: AnomalyFlag | undefined }) {
  if (!flag) return null
  if (flag.status === 'insufficient_baseline') {
    return <StatusPill status="info">Baseline building</StatusPill>
  }
  if (flag.flagged) {
    return <StatusPill status="attention">Outside usual · {plural(flag.consecutive_count, 'night')}</StatusPill>
  }
  return <StatusPill status="good">Within usual</StatusPill>
}

function VitalChart({ metricKey, data, flag }: { metricKey: string; data: MetricSummary; flag: AnomalyFlag | undefined }) {
  const meta = METRICS[metricKey] ?? { label: metricKey, unit: '', metric: 'main' as const, digits: 1 }
  const fmt = (v: number) => formatNumber(v, meta.digits)
  return (
    <Card>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <SectionLabel className="mb-0">{meta.label}</SectionLabel>
        <span className="text-sm text-fg-muted">
          7-day avg <b className="font-heading text-fg">{fmt(data.avg_7d ?? Number.NaN)}</b> · 28-day{' '}
          <b className="font-heading text-fg">{fmt(data.avg_28d ?? Number.NaN)}</b> {meta.unit}
        </span>
      </div>
      <div className="mb-3">
        <AnomalyBadge flag={flag} />
      </div>
      {data.points.length === 0 ? (
        <EmptyState title="No data synced yet">It appears here after your tracker's next sync.</EmptyState>
      ) : (
        <TrendChart
          data={data.points}
          series={[{ key: 'value', label: meta.label, metric: meta.metric }]}
          unit={meta.unit}
          ariaLabel={`${meta.label} over the past 28 days`}
          formatValue={fmt}
          baseline={data.avg_28d !== null ? { value: data.avg_28d, label: `28-day avg ${fmt(data.avg_28d)}` } : undefined}
        />
      )}
    </Card>
  )
}

export function Vitals() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['vitals'], queryFn: () => fetchVitals(28) })

  return (
    <div className="space-y-6">
      <Masthead kicker="Field notes · Vitals" title="Vitals" />
      <p className="text-fg-muted">The past 28 nights, with anomaly flags vs. your personal baseline.</p>

      {isLoading && <p className="text-fg-muted">Loading vitals…</p>}
      {isError && <p className="text-attention-text">Could not load vitals.</p>}

      {data && (
        <div className="grid gap-6 lg:grid-cols-2">
          {Object.entries(data.metrics).map(([metric, metricData]) => (
            <VitalChart key={metric} metricKey={metric} data={metricData} flag={data.anomaly_flags[metric]} />
          ))}
        </div>
      )}
    </div>
  )
}
