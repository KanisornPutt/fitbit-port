import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fetchTrend, fetchWorkoutTrend } from '../lib/api'

export function Activity() {
  const steps = useQuery({ queryKey: ['trend', 'steps'], queryFn: () => fetchTrend('steps', 28) })
  const activeZoneMinutes = useQuery({
    queryKey: ['trend', 'active_zone_minutes_total'],
    queryFn: () => fetchTrend('active_zone_minutes_total', 28),
  })
  const sedentary = useQuery({
    queryKey: ['trend', 'sedentary_minutes'],
    queryFn: () => fetchTrend('sedentary_minutes', 28),
  })
  const workouts = useQuery({ queryKey: ['workouts'], queryFn: () => fetchWorkoutTrend(28) })

  const isLoading = steps.isLoading || activeZoneMinutes.isLoading || sedentary.isLoading || workouts.isLoading
  const isError = steps.isError || activeZoneMinutes.isError || sedentary.isError || workouts.isError

  return (
    <div className="p-6 space-y-6">
      <h2 className="text-lg font-medium">Activity</h2>

      {isLoading && <p>Loading activity data...</p>}
      {isError && <p className="text-red-600">Could not load activity data.</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="border rounded p-3">
          <h3 className="font-medium text-sm mb-1">Steps</h3>
          <p className="text-xs text-gray-500 mb-1">
            7d avg {steps.data?.avg_7d ?? '—'} · 28d avg {steps.data?.avg_28d ?? '—'}
          </p>
          <ResponsiveContainer width="100%" height={100}>
            <LineChart data={steps.data?.points ?? []}>
              <XAxis dataKey="date" tick={false} />
              <YAxis width={40} tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line type="monotone" dataKey="value" stroke="#16a34a" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="border rounded p-3">
          <h3 className="font-medium text-sm mb-1">Active zone minutes</h3>
          <p className="text-xs text-gray-500 mb-1">
            7d avg {activeZoneMinutes.data?.avg_7d ?? '—'} · 28d avg {activeZoneMinutes.data?.avg_28d ?? '—'}
          </p>
          <ResponsiveContainer width="100%" height={100}>
            <LineChart data={activeZoneMinutes.data?.points ?? []}>
              <XAxis dataKey="date" tick={false} />
              <YAxis width={40} tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line type="monotone" dataKey="value" stroke="#ea580c" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="border rounded p-3">
          <h3 className="font-medium text-sm mb-1">Sedentary minutes</h3>
          <p className="text-xs text-gray-500 mb-1">
            7d avg {sedentary.data?.avg_7d ?? '—'} · 28d avg {sedentary.data?.avg_28d ?? '—'}
          </p>
          <ResponsiveContainer width="100%" height={100}>
            <LineChart data={sedentary.data?.points ?? []}>
              <XAxis dataKey="date" tick={false} />
              <YAxis width={40} tick={{ fontSize: 10 }} />
              <Tooltip />
              <Line type="monotone" dataKey="value" stroke="#64748b" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <section>
        <h3 className="font-medium mb-2">Workouts</h3>
        {workouts.data?.workouts.length === 0 && <p className="text-sm text-gray-500">No workouts synced yet.</p>}
        <ul className="space-y-1">
          {workouts.data?.workouts.map((workout) => (
            <li key={workout.id} className="text-sm border-b pb-1">
              {new Date(workout.start_time).toLocaleString()} · {workout.display_name ?? workout.exercise_type}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
