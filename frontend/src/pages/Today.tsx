import { useQuery } from '@tanstack/react-query'
import { JournalForm } from '../components/JournalForm'
import { fetchSummary } from '../lib/api'

function VitalRow({ label, metric }: { label: string; metric: { latest: number | null; avg_7d: number | null; avg_28d: number | null } | undefined }) {
  if (!metric) return null
  return (
    <div className="flex justify-between text-sm py-1 border-b last:border-0">
      <span>{label}</span>
      <span>
        {metric.latest ?? '—'}{' '}
        <span className="text-gray-500">
          (7d avg {metric.avg_7d ?? '—'}, 28d avg {metric.avg_28d ?? '—'})
        </span>
      </span>
    </div>
  )
}

export function Today() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['summary'], queryFn: fetchSummary })

  return (
    <div className="p-6 space-y-6">
      <section>
        <h2 className="text-lg font-medium">Recovery score</h2>
        <p className="text-sm text-gray-500">Coming in a later phase — this page shows raw synced data for now.</p>
      </section>

      {isLoading && <p>Loading today's data...</p>}
      {isError && <p className="text-red-600">Could not load today's data.</p>}

      {data && (
        <>
          <section>
            <h2 className="text-lg font-medium mb-1">Last night's sleep</h2>
            {data.last_night_sleep ? (
              <div className="text-sm">
                <p>
                  {Math.round(data.last_night_sleep.duration_minutes)} minutes ·{' '}
                  {new Date(data.last_night_sleep.start_time).toLocaleTimeString()} –{' '}
                  {new Date(data.last_night_sleep.end_time).toLocaleTimeString()}
                </p>
                <ul className="text-gray-500">
                  {Object.entries(data.last_night_sleep.stage_minutes).map(([stage, minutes]) => (
                    <li key={stage}>
                      {stage}: {Math.round(minutes)} min
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm text-gray-500">No sleep data synced yet.</p>
            )}
          </section>

          <section>
            <h2 className="text-lg font-medium mb-1">RHR / HRV vs 7/28-day average</h2>
            <VitalRow label="Resting heart rate (bpm)" metric={data.vitals.resting_heart_rate_bpm} />
            <VitalRow label="Heart rate variability (ms)" metric={data.vitals.heart_rate_variability_ms} />
          </section>

          <section>
            <h2 className="text-lg font-medium mb-1">Today's activity</h2>
            <p className="text-sm">
              {data.today_activity.steps ?? '—'} steps · {data.today_activity.active_energy_kcal ?? '—'} kcal active energy
            </p>
          </section>
        </>
      )}

      <JournalForm />
    </div>
  )
}
