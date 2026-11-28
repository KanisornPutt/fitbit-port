import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { Card, SectionLabel } from '../components/ui'
import { fetchGoals, fetchTrend, fetchWorkoutTrend, type Workout } from '../lib/api'
import { activityColorForSteps, activityIntensityForSteps, activityLabelForSteps } from '../lib/calendarColors'

function dateKey(d: Date): string {
  // Local date (toISOString is UTC and lags a day before 07:00 in Bangkok).
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function TrendCard({
  label,
  color,
  points,
  avg7d,
  avg28d,
}: {
  label: string
  color: string
  points: { date: string; value: number }[]
  avg7d: number | null | undefined
  avg28d: number | null | undefined
}) {
  return (
    <Card>
      <SectionLabel>{label}</SectionLabel>
      <p className="mb-1 font-mono text-xs text-text-muted">
        7d {avg7d ?? '—'} · 28d {avg28d ?? '—'}
      </p>
      <ResponsiveContainer width="100%" height={100}>
        <LineChart data={points}>
          <XAxis dataKey="date" tick={false} />
          <YAxis width={40} tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} />
          <Tooltip contentStyle={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-card)', color: 'var(--color-text-primary)' }} />
          <Line type="monotone" dataKey="value" stroke={color} dot={false} strokeWidth={2} />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function Activity() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  const steps = useQuery({ queryKey: ['trend', 'steps', 365], queryFn: () => fetchTrend('steps', 365) })
  const activeZoneMinutes = useQuery({
    queryKey: ['trend', 'active_zone_minutes_total'],
    queryFn: () => fetchTrend('active_zone_minutes_total', 28),
  })
  const sedentary = useQuery({
    queryKey: ['trend', 'sedentary_minutes'],
    queryFn: () => fetchTrend('sedentary_minutes', 28),
  })
  const workouts = useQuery({ queryKey: ['workouts'], queryFn: () => fetchWorkoutTrend(28) })
  const goals = useQuery({ queryKey: ['goals'], queryFn: fetchGoals })

  const isLoading = steps.isLoading || activeZoneMinutes.isLoading || sedentary.isLoading || workouts.isLoading
  const isError = steps.isError || activeZoneMinutes.isError || sedentary.isError || workouts.isError

  const stepsByDate = Object.fromEntries((steps.data?.points ?? []).map((p) => [p.date, p.value]))
  const stepsGoal = goals.data?.goals.find((g) => g.metric === 'steps')?.target ?? null

  const workoutsByDate: Record<string, Workout[]> = {}
  for (const workout of workouts.data?.workouts ?? []) {
    const key = workout.start_time.slice(0, 10)
    ;(workoutsByDate[key] ??= []).push(workout)
  }

  const weekPoints = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (6 - i))
    const key = dateKey(d)
    return { date: key, value: stepsByDate[key] ?? null }
  })

  const todayKey = dateKey(new Date())
  const selectedIsToday = selectedDate === todayKey
  const selectedSteps = selectedDate ? stepsByDate[selectedDate] : undefined
  const selectedGoalExceeded = selectedSteps !== undefined && stepsGoal !== null && selectedSteps >= stepsGoal
  const selectedWorkouts = selectedDate && selectedGoalExceeded ? workoutsByDate[selectedDate] ?? [] : []

  return (
    <div className="space-y-6 p-8">
      {isLoading && <p className="text-sm text-text-muted">Loading activity data...</p>}
      {isError && <p className="text-sm text-status-red">Could not load activity data.</p>}

      <Card>
        <SectionLabel>This week's steps</SectionLabel>
        <p className="mb-1 font-mono text-xs text-text-muted">
          7d avg {steps.data?.avg_7d ?? '—'} {stepsGoal !== null ? `· goal ${stepsGoal}` : '· no steps goal set'}
        </p>
        <ResponsiveContainer width="100%" height={100}>
          <LineChart data={weekPoints}>
            <XAxis dataKey="date" tick={false} />
            <YAxis width={40} tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} />
            <Tooltip contentStyle={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-card)', color: 'var(--color-text-primary)' }} />
            <Line type="monotone" dataKey="value" stroke="var(--color-status-green)" strokeWidth={2} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <SectionLabel>History</SectionLabel>
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            colorFor={(key) => activityColorForSteps(stepsByDate[key], stepsGoal, key === todayKey)}
            labelFor={(key) => activityLabelForSteps(stepsByDate[key], stepsGoal, key === todayKey)}
            intensityFor={(key) => activityIntensityForSteps(stepsByDate[key], stepsGoal, key === todayKey)}
            titleFor={(key) => (stepsByDate[key] !== undefined ? `${stepsByDate[key]} steps` : 'No data')}
            onDayClick={setSelectedDate}
            selectedDate={selectedDate}
          />
        </Card>

        <Card>
          <SectionLabel>Selected day</SectionLabel>
          {!selectedDate && <p className="text-sm text-text-muted">Tap a day to see details.</p>}
          {selectedDate && selectedSteps === undefined && (
            <p className="text-sm text-text-muted">No activity data for {selectedDate}.</p>
          )}
          {selectedDate && selectedSteps !== undefined && (
            <div>
              <div className="font-mono text-2xl text-text-primary">
                {selectedSteps}
                <span className="ml-1 text-sm font-normal text-text-muted">steps</span>
              </div>
              <div className="mt-1 text-xs text-text-muted">
                {selectedDate}
                {selectedIsToday && ' · today, in progress'}
              </div>

              {selectedGoalExceeded && (
                <div className="mt-3 border-t border-border-card pt-3">
                  <div
                    className={`mb-1 text-xs font-semibold ${selectedIsToday ? 'text-text-secondary' : 'text-status-green'}`}
                  >
                    {selectedIsToday ? 'Goal reached so far · workouts' : 'Goal exceeded · workouts'}
                  </div>
                  {selectedWorkouts.length === 0 && (
                    <p className="text-sm text-text-muted">No workouts logged this day.</p>
                  )}
                  <div className="space-y-1">
                    {selectedWorkouts.map((workout) => (
                      <div key={workout.id} className="text-sm text-text-secondary">
                        {new Date(workout.start_time).toLocaleTimeString(undefined, {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}{' '}
                        · {workout.display_name ?? workout.exercise_type}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <TrendCard
          label="Steps (28d)"
          color="var(--color-status-green)"
          points={(steps.data?.points ?? []).filter((p) => p.date >= dateKey(new Date(Date.now() - 27 * 86400000)))}
          avg7d={steps.data?.avg_7d}
          avg28d={steps.data?.avg_28d}
        />
        <TrendCard
          label="Active zone minutes"
          color="var(--color-status-amber)"
          points={activeZoneMinutes.data?.points ?? []}
          avg7d={activeZoneMinutes.data?.avg_7d}
          avg28d={activeZoneMinutes.data?.avg_28d}
        />
        <TrendCard
          label="Sedentary minutes"
          color="var(--color-text-muted)"
          points={sedentary.data?.points ?? []}
          avg7d={sedentary.data?.avg_7d}
          avg28d={sedentary.data?.avg_28d}
        />
      </div>

      <Card>
        <SectionLabel>Workouts</SectionLabel>
        {workouts.data?.workouts.length === 0 && <p className="text-sm text-text-muted">No workouts synced yet.</p>}
        <div>
          {workouts.data?.workouts.map((workout) => (
            <div key={workout.id} className="border-b border-border-card py-1.5 text-sm text-text-secondary last:border-0">
              {new Date(workout.start_time).toLocaleString()} · {workout.display_name ?? workout.exercise_type}
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
