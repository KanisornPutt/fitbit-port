import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { type MetricSummary, fetchVitals } from '../lib/api'

const METRIC_LABELS: Record<string, string> = {
  heart_rate_variability_ms: 'HRV (ms)',
  resting_heart_rate_bpm: 'Resting heart rate (bpm)',
  oxygen_saturation_avg_pct: 'SpO2 (%)',
  respiratory_rate_breaths_per_min: 'Breathing rate (breaths/min)',
  skin_temp_nightly_celsius: 'Skin temperature (°C)',
}

function VitalChart({ label, data }: { label: string; data: MetricSummary }) {
  return (
    <div className="border rounded p-3">
      <div className="flex justify-between items-baseline mb-1">
        <h3 className="font-medium text-sm">{label}</h3>
        <span className="text-xs text-gray-500">
          7d avg {data.avg_7d ?? '—'} · 28d avg {data.avg_28d ?? '—'}
        </span>
      </div>
      {data.points.length === 0 ? (
        <p className="text-xs text-gray-500">No data synced yet.</p>
      ) : (
        <ResponsiveContainer width="100%" height={120}>
          <LineChart data={data.points}>
            <XAxis dataKey="date" tick={false} />
            <YAxis domain={['auto', 'auto']} width={40} tick={{ fontSize: 10 }} />
            <Tooltip />
            <Line type="monotone" dataKey="value" stroke="#2563eb" dot={false} strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

export function Vitals() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['vitals'], queryFn: () => fetchVitals(28) })

  return (
    <div className="p-6 space-y-4">
      <h2 className="text-lg font-medium">Vitals trends</h2>
      <p className="text-sm text-gray-500">7/28-day lines. Anomaly flags come in a later phase.</p>

      {isLoading && <p>Loading vitals...</p>}
      {isError && <p className="text-red-600">Could not load vitals.</p>}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          {Object.entries(data.metrics).map(([metric, metricData]) => (
            <VitalChart key={metric} label={METRIC_LABELS[metric] ?? metric} data={metricData} />
          ))}
        </div>
      )}
    </div>
  )
}
