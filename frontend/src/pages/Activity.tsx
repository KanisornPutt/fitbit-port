import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MonthCalendar, startOfMonth } from '../components/Calendar'
import { TrendChart } from '../components/Chart'
import type { MetricKey } from '../lib/chart'
import { Card, EmptyState, Masthead, SectionLabel } from '../components/ui'
import { fetchGoals, fetchTrend, fetchWorkoutTrend, type Workout } from '../lib/api'
import { activityColorForSteps, activityIntensityForSteps, activityLabelForSteps } from '../lib/calendarColors'
import { localDateKey as dateKey, formatClock, formatDay } from '../lib/dates'
import { formatNumber } from '../lib/format'

function TrendCard({
  label,
  unit,
  metric,
  points,
  avg7d,
  avg28d,
}: {
  label: string
  unit: string
  metric: MetricKey
  points: { date: string; value: number }[]
  avg7d: number | null | undefined
  avg28d: number | null | undefined
}) {
  return (
    <Card>
      <SectionLabel>{label}</SectionLabel>
      <p className="mb-2 text-sm text-fg-muted">
        7-day avg <b className="font-heading text-fg">{formatNumber(avg7d)}</b> · 28-day{' '}
        <b className="font-heading text-fg">{formatNumber(avg28d)}</b>
      </p>
      {points.length === 0 ? (
        <EmptyState title="No data synced yet" />
      ) : (
        <TrendChart
          data={points}
          series={[{ key: 'value', label, metric }]}
          unit={unit}
          ariaLabel={`${label} over the past 28 days`}
          aspect={2.2}
        />
      )}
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
    <div className="space-y-6">
      <Masthead kicker="Field notes · Activity" title="Activity" />
      {isLoading && <p className="text-sm text-fg-muted">Loading activity data...</p>}
      {isError && <p className="text-sm text-attention-text">Could not load activity data.</p>}

      <Card>
        <SectionLabel>This week's steps</SectionLabel>
        <p className="mb-2 text-sm text-fg-muted">
          7-day avg {formatNumber(steps.data?.avg_7d)} {stepsGoal !== null ? `· goal ${formatNumber(stepsGoal)}` : '· no steps goal set'}
        </p>
        <TrendChart
          data={weekPoints}
          series={[{ key: 'value', label: 'Steps', metric: 'steps', kind: 'bar' }]}
          unit="steps"
          ariaLabel="Daily steps for the past seven days"
          goal={stepsGoal !== null ? { value: stepsGoal, label: `goal ${formatNumber(stepsGoal)}` } : undefined}
        />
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
            titleFor={(key) => (stepsByDate[key] !== undefined ? `${formatNumber(stepsByDate[key])} steps` : 'No data')}
            onDayClick={setSelectedDate}
            selectedDate={selectedDate}
          />
        </Card>

        <Card>
          <SectionLabel>Selected day</SectionLabel>
          {!selectedDate && <p className="text-sm text-fg-muted">Tap a day to see details.</p>}
          {selectedDate && selectedSteps === undefined && (
            <p className="text-sm text-fg-muted">No activity data for {formatDay(selectedDate)}.</p>
          )}
          {selectedDate && selectedSteps !== undefined && (
            <div>
              <div className="font-heading text-2xl text-fg">
                {formatNumber(selectedSteps)}
                <span className="ml-1 text-sm font-normal text-fg-muted">steps</span>
              </div>
              <div className="mt-1 text-sm text-fg-muted">
                {formatDay(selectedDate)}
                {selectedIsToday && ' · today, in progress'}
              </div>

              {selectedGoalExceeded && (
                <div className="mt-3 border-t border-border pt-3">
                  <div
                    className={`mb-1 text-sm font-semibold ${selectedIsToday ? 'text-fg' : 'text-good-text'}`}
                  >
                    {selectedIsToday ? 'Goal reached so far · workouts' : 'Goal exceeded · workouts'}
                  </div>
                  {selectedWorkouts.length === 0 && (
                    <p className="text-sm text-fg-muted">No workouts logged this day.</p>
                  )}
                  <div className="space-y-1">
                    {selectedWorkouts.map((workout) => (
                      <div key={workout.id} className="text-sm text-fg">
                        {formatClock(workout.start_time)}{' '}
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

      <div className="grid gap-6 xl:grid-cols-3">
        <TrendCard
          label="Steps (28 days)"
          unit="steps"
          metric="steps"
          points={(steps.data?.points ?? []).filter((p) => p.date >= dateKey(new Date(Date.now() - 27 * 86400000)))}
          avg7d={steps.data?.avg_7d}
          avg28d={steps.data?.avg_28d}
        />
        <TrendCard
          label="Active zone minutes"
          unit="minutes"
          metric="main"
          points={activeZoneMinutes.data?.points ?? []}
          avg7d={activeZoneMinutes.data?.avg_7d}
          avg28d={activeZoneMinutes.data?.avg_28d}
        />
        <TrendCard
          label="Sedentary minutes"
          unit="minutes"
          metric="mood"
          points={sedentary.data?.points ?? []}
          avg7d={sedentary.data?.avg_7d}
          avg28d={sedentary.data?.avg_28d}
        />
      </div>

      <Card>
        <SectionLabel>Workouts</SectionLabel>
        {workouts.data?.workouts.length === 0 && <p className="text-sm text-fg-muted">No workouts synced yet.</p>}
        <div>
          {workouts.data?.workouts.map((workout) => (
            <div key={workout.id} className="border-b border-border py-1.5 text-sm text-fg last:border-0">
              {formatDay(workout.start_time)}, {formatClock(workout.start_time)} · {workout.display_name ?? workout.exercise_type}
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
