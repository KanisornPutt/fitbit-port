/* Period comparison (this week vs. last week) — UI-only, built on the
   generic /api/trends endpoint the metrics layer already serves. No new
   backend logic, per the "Dashboard Refinement" phase scope. */

import { useQuery } from '@tanstack/react-query'
import { Card, SectionLabel } from './ui'
import { fetchTrend } from '../lib/api'

type ComparisonMetric = { metric: string; label: string; higherIsBetter: boolean }

const METRICS: ComparisonMetric[] = [
  { metric: 'steps', label: 'Steps', higherIsBetter: true },
  { metric: 'active_zone_minutes_total', label: 'Active zone minutes', higherIsBetter: true },
  { metric: 'resting_heart_rate_bpm', label: 'Resting heart rate', higherIsBetter: false },
  { metric: 'heart_rate_variability_ms', label: 'HRV', higherIsBetter: true },
  { metric: 'sedentary_minutes', label: 'Sedentary minutes', higherIsBetter: false },
]

function average(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

function ComparisonRow({ metric, label, higherIsBetter }: ComparisonMetric) {
  const { data } = useQuery({
    queryKey: ['trend-comparison', metric],
    queryFn: () => fetchTrend(metric, 14),
  })

  const points = Array.isArray(data?.points) ? data.points : []
  const thisWeek = average(points.slice(-7).map((p) => p.value))
  const lastWeek = average(points.slice(-14, -7).map((p) => p.value))

  if (thisWeek === null || lastWeek === null) {
    return (
      <div className="flex items-center justify-between border-b border-border-card py-2 text-sm last:border-0">
        <span className="text-text-secondary">{label}</span>
        <span className="text-text-muted">Not enough history yet</span>
      </div>
    )
  }

  const delta = thisWeek - lastWeek
  const improved = higherIsBetter ? delta >= 0 : delta <= 0
  const arrow = delta === 0 ? '→' : delta > 0 ? '↑' : '↓'
  const colorClass = delta === 0 ? 'text-text-muted' : improved ? 'text-status-green' : 'text-status-red'

  return (
    <div className="flex items-center justify-between border-b border-border-card py-2 text-sm last:border-0">
      <span className="text-text-secondary">{label}</span>
      <span className="flex items-center gap-2 font-mono">
        <span className="text-text-primary">{thisWeek.toFixed(1)}</span>
        <span className="text-text-muted">vs {lastWeek.toFixed(1)}</span>
        <span className={colorClass}>
          {arrow} {Math.abs(delta).toFixed(1)}
        </span>
      </span>
    </div>
  )
}

export function PeriodComparison() {
  return (
    <Card>
      <SectionLabel>This week vs. last week</SectionLabel>
      <div>
        {METRICS.map((m) => (
          <ComparisonRow key={m.metric} {...m} />
        ))}
      </div>
    </Card>
  )
}
