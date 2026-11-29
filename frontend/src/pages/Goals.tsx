import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Card, Masthead, ProgressRing, SectionLabel } from '../components/ui'
import { type Goal, createGoal, fetchGoals } from '../lib/api'

const METRIC_OPTIONS: { value: string; label: string }[] = [
  { value: 'steps', label: 'Steps' },
  { value: 'active_zone_minutes_total', label: 'Active zone minutes' },
  { value: 'active_energy_kcal', label: 'Active energy (kcal)' },
  { value: 'total_calories_kcal', label: 'Total calories (kcal)' },
  { value: 'resting_heart_rate_bpm', label: 'Resting heart rate (bpm)' },
  { value: 'heart_rate_variability_ms', label: 'HRV (ms)' },
]

const METRIC_LABELS: Record<string, string> = Object.fromEntries(METRIC_OPTIONS.map((m) => [m.value, m.label]))

function GoalCard({ goal }: { goal: Goal }) {
  const label = METRIC_LABELS[goal.metric] ?? goal.metric
  const hasData = goal.current !== null && goal.progress !== null

  return (
    <Card className="flex items-center gap-4">
      <ProgressRing
        progress={goal.progress ?? 0}
        label={hasData ? `${Math.round((goal.progress ?? 0) * 100)}%` : '—'}
        // Goal-met (direction-aware) comes from the backend. Today's
        // still-accumulating value never gets a pass/fail colour.
        color={hasData && goal.met && !goal.in_progress ? 'var(--good)' : 'var(--main)'}
      />
      <div>
        <SectionLabel>{label}</SectionLabel>
        <div className="font-heading text-lg text-fg">
          {hasData ? goal.current : '—'} <span className="text-fg-muted">/ {goal.target}</span>
        </div>
        {hasData && goal.direction === 'lower' && (
          <div className="mt-1 text-sm text-fg-muted">Lower is better</div>
        )}
        {hasData && goal.in_progress && <div className="mt-1 text-sm text-fg-muted">Today so far · in progress</div>}
        {!hasData && <div className="mt-1 text-sm text-fg-muted">No synced data yet for this metric.</div>}
      </div>
    </Card>
  )
}

function NewGoalForm() {
  const queryClient = useQueryClient()
  const [metric, setMetric] = useState(METRIC_OPTIONS[0].value)
  const [target, setTarget] = useState('')

  const mutation = useMutation({
    mutationFn: createGoal,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['goals'] })
      setTarget('')
    },
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = Number(target)
    if (!target || Number.isNaN(parsed) || parsed <= 0) return
    mutation.mutate({ metric, target: parsed })
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
      <label className="text-sm text-fg">
        <span className="mb-1 block text-sm uppercase tracking-wider text-fg-muted">Metric</span>
        <select
          value={metric}
          onChange={(e) => setMetric(e.target.value)}
          className="rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-fg"
        >
          {METRIC_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm text-fg">
        <span className="mb-1 block text-sm uppercase tracking-wider text-fg-muted">Target</span>
        <input
          type="number"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="e.g. 10000"
          className="w-32 rounded-lg border border-border bg-surface-2 px-2 py-1.5 font-heading text-fg"
        />
      </label>
      <button
        type="submit"
        disabled={mutation.isPending}
        className="rounded-lg bg-main px-3 py-1.5 text-sm font-medium text-on-main disabled:opacity-50"
      >
        {mutation.isPending ? 'Adding…' : 'Add goal'}
      </button>
      {mutation.isError && <p className="text-sm text-attention-text">Could not create goal — try again.</p>}
    </form>
  )
}

export function Goals() {
  const { data, isLoading, isError } = useQuery({ queryKey: ['goals'], queryFn: fetchGoals })

  return (
    <div className="space-y-6">
      <Masthead kicker="Field notes · Goals" title="Goals" />
      <Card>
        <SectionLabel>New goal</SectionLabel>
        <NewGoalForm />
      </Card>

      {isLoading && <p className="text-sm text-fg-muted">Loading goals…</p>}
      {isError && <p className="text-sm text-attention-text">Could not load goals.</p>}

      {data && data.goals.length === 0 && (
        <p className="text-sm text-fg-muted">No goals yet — add one above to start tracking progress.</p>
      )}

      {data && data.goals.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.goals.map((goal) => (
            <GoalCard key={goal.id} goal={goal} />
          ))}
        </div>
      )}
    </div>
  )
}
