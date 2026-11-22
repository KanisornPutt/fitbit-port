import { useQuery } from '@tanstack/react-query'
import { fetchSleep } from '../lib/api'

export function Sleep() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['sleep'], queryFn: () => fetchSleep(28) })

  return (
    <div className="p-6 space-y-6">
      <h2 className="text-lg font-medium">Sleep</h2>

      {isLoading && <p>Loading sleep data...</p>}
      {isError && <p className="text-red-600">Could not load sleep data.</p>}

      {data && (
        <>
          <section className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div>
              <div className="text-gray-500">Avg duration (7d)</div>
              <div>{data.avg_duration_minutes_7d ?? '—'} min</div>
            </div>
            <div>
              <div className="text-gray-500">Avg duration (28d)</div>
              <div>{data.avg_duration_minutes_28d ?? '—'} min</div>
            </div>
            <div>
              <div className="text-gray-500">Sleep debt (7d)</div>
              <div>{data.sleep_debt_minutes_7d ?? '—'} min</div>
            </div>
            <div>
              <div className="text-gray-500">Bedtime consistency (stddev)</div>
              <div>{data.bedtime_consistency_stddev_minutes_7d ?? '—'} min</div>
            </div>
          </section>

          <section>
            <h3 className="font-medium mb-2">Recent sessions</h3>
            {data.sessions.length === 0 && <p className="text-sm text-gray-500">No sleep sessions synced yet.</p>}
            <ul className="space-y-2">
              {data.sessions.map((session) => (
                <li key={session.id} className="text-sm border-b pb-2">
                  <div>
                    {new Date(session.start_time).toLocaleDateString()} · {Math.round(session.duration_minutes)} min
                  </div>
                  <div className="text-gray-500">
                    {Object.entries(session.stage_minutes)
                      .map(([stage, minutes]) => `${stage} ${Math.round(minutes)}m`)
                      .join(' · ')}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
