/* Add-goal flow: pick a metric from icon chips, then a target with its unit,
   suggested round numbers and your own 28-day average as a starting point.
   A second goal for the same metric is allowed but flagged; edit or delete the
   existing one from its card. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { type Goal, createGoal } from '../../lib/api'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDurationWords } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { Button, Card, Note } from '../ui'
import { fetchGoalSeries } from './goalApi'
import { DurationTarget } from './DurationTarget'
import { GoalIcon } from './GoalIcon'
import { DaysPerWeek, TimeTarget } from './HabitFields'
import { GOAL_METRICS, LOWER_IS_BETTER, formatGoalValue, maxTarget, metaFor, targetProblem } from './goalMeta'

export function AddGoal({ existing, emphasised = false }: { existing: Goal[]; emphasised?: boolean }) {
  const queryClient = useQueryClient()
  const id = useId()
  const [metric, setMetric] = useState(GOAL_METRICS[0].metric)
  const meta = metaFor(metric)
  const [target, setTarget] = useState(String(meta.suggestions[1] ?? ''))
  const [error, setError] = useState<string | null>(null)
  const invalid = error !== null
  const isTime = meta.kind === 'time'
  // Days (nights) a week: always on for time goals (default 5); an optional switch for daily goals.
  const [days, setDays] = useState<number | null>(null)

  const avg = useQuery({
    queryKey: ['goalSeries', metric, 28],
    queryFn: () => fetchGoalSeries(metric, 28),
    staleTime: 300_000,
    enabled: !isTime,
  })
  // A weekly goal compares against a weekly total: the daily average x 7.
  const avgDaily = avg.data?.avg_28d ?? null
  const avg28 = avgDaily === null ? null : meta.period === 'week' ? avgDaily * 7 : avgDaily

  const mutation = useMutation({
    mutationFn: createGoal,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['goals'] }),
  })

  function pick(next: string) {
    setMetric(next)
    setTarget(String(metaFor(next).suggestions[1] ?? ''))
    setDays(metaFor(next).kind === 'time' ? 5 : null)
    setError(null)
    mutation.reset()
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = target === '' && isTime ? NaN : Number(target)
    const problem = target || isTime ? targetProblem(meta, parsed) : targetProblem(meta, 0)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    mutation.mutate(days === null ? { metric, target: parsed } : { metric, target: parsed, days_per_week: days })
  }

  const already = existing.filter((g) => g.metric === metric)
  const lower = LOWER_IS_BETTER.has(metric)
  const avgSuggestion = avg28 === null ? null : avg28 >= 1000 ? Math.round(avg28 / 100) * 100 : Math.round(avg28)
  const suggestions = isTime ? [] : Array.from(new Set([...meta.suggestions, ...(avgSuggestion ? [avgSuggestion] : [])]))

  return (
    <Card
      as="section"
      aria-labelledby={`${id}-title`}
      className={emphasised ? 'border-main-text' : undefined}
      style={emphasised ? { borderWidth: 2 } : undefined}
    >
      <h2 id={`${id}-title`} className="mb-1 flex items-center gap-2 font-heading text-[1.375rem] leading-tight font-bold">
        <GoalIcon name="plus" size={22} className="text-main-text" />
        Add a goal
      </h2>
      <p className="m-0 mb-5 text-[0.9375rem] text-fg-muted">Pick what to track, then a target.</p>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-5 @[1180px]:grid-cols-2 @[1180px]:gap-x-10">
        <fieldset className="m-0 grid min-w-0 gap-2.5 border-0 p-0 @[1180px]:row-span-3">
          <legend className="mb-2.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">1 · What to track</legend>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 @[1180px]:grid-cols-3">
            {GOAL_METRICS.map((m) => {
              const active = m.metric === metric
              const has = existing.some((g) => g.metric === m.metric)
              const c = METRIC_COLOR[m.family]
              return (
                <button
                  key={m.metric}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pick(m.metric)}
                  className={`flex min-h-12 items-center gap-2.5 rounded-[14px] border px-3 py-2 text-left text-[0.9375rem] font-semibold leading-tight ${
                    active ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface-2 text-fg hover:border-rule-strong'
                  }`}
                  style={active ? { boxShadow: 'inset 0 0 0 1px var(--main-text)' } : undefined}
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ background: c.band, color: c.text }}>
                    <GoalIcon name={m.icon} size={18} />
                  </span>
                  <span className="min-w-0">
                    {m.label}
                    {has && <span className="block text-xs font-medium text-fg-muted">Goal set</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <div className="grid min-w-0 grid-cols-1 gap-2.5">
          {isTime ? (
            <TimeTarget
              legend={`2 · ${metric === 'bedtime' ? 'Bed by' : 'Up by'}`}
              minutes={target === '' ? NaN : Number(target)}
              suggestions={meta.suggestions}
              invalid={invalid}
              describedBy={`${id}-hint`}
              onChange={(m) => {
                setTarget(Number.isNaN(m) ? '' : String(m))
                setError(null)
              }}
            />
          ) : meta.duration ? (
            <DurationTarget
              legend={`2 · ${meta.period === 'week' ? 'Weekly' : 'Daily'} target`}
              minutes={Number(target) || 0}
              weekly={meta.period === 'week'}
              maxMinutes={maxTarget(meta) as number}
              invalid={invalid}
              describedBy={`${id}-hint`}
              onChange={(m) => {
                setTarget(String(m))
                setError(null)
              }}
            />
          ) : (
            <>
              <label htmlFor={`${id}-target`} className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
                2 · {meta.period === 'week' ? 'Weekly' : 'Daily'} target ({meta.unit})
              </label>
              <div
                className={`flex min-h-12 items-center rounded-[14px] border bg-surface-2 px-3 focus-within:border-main-text ${
                  invalid ? 'border-attention-text' : 'border-border'
                }`}
              >
                <input
                  id={`${id}-target`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={target}
                  aria-invalid={invalid || undefined}
                  aria-describedby={`${id}-hint`}
                  onChange={(e) => setTarget(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent py-2 font-heading text-[1.5rem] font-bold text-fg tabular-nums outline-none"
                />
                <span className="pl-2 text-[0.9375rem] font-semibold text-fg-muted">{meta.unit}</span>
              </div>
            </>
          )}
          {!isTime && (
          <div className="flex flex-wrap gap-2" aria-label="Suggested targets" role="group">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setTarget(String(s))
                  setError(null)
                }}
                className={`min-h-11 rounded-full border px-3.5 text-sm font-semibold tabular-nums ${
                  Number(target) === s ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface text-fg'
                }`}
              >
                {formatGoalValue(meta, s)}
                {s === avgSuggestion && !meta.suggestions.includes(s) && (
                  <span className="font-medium text-fg-muted"> · your avg</span>
                )}
              </button>
            ))}
          </div>
          )}
          {(isTime || meta.daysOption) && (
            <DaysPerWeek value={days} onChange={setDays} optional={!isTime} noun={isTime ? 'nights' : 'days'} />
          )}
          <p id={`${id}-hint`} className="m-0 text-sm text-fg-muted">
            {invalid ? (
              <span className="font-semibold text-attention-text">{error}</span>
            ) : isTime ? (
              metric === 'bedtime'
                ? 'A night is met when you settle down at or before this time. The day starts at noon, so 00:30 is later than 23:00.'
                : 'A night is met when your final wake-up is at or before this time.'
            ) : avg28 !== null ? (
              <>
                Your 28-day average is <b className="font-semibold text-fg">{meta.duration ? formatDurationWords(avg28) : `${formatNumber(avg28, meta.digits)} ${meta.unit}`}</b>.
              </>
            ) : (
              'No recent data for this metric yet.'
            )}
            {lower && ' Lower is better: the goal is met at or below the target.'}
          </p>
        </div>

        {already.length > 0 && (
          <Note>
            You already have a {meta.label.toLowerCase()} goal ({already.map((g) => formatGoalValue(meta, g.target)).join(', ')}
            {meta.duration || isTime ? '' : ` ${meta.unit}`}). Edit or delete it from its card, or add this one alongside it.
          </Note>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? 'Adding…' : 'Add goal'}
          </Button>
          <span aria-live="polite" className="text-sm">
            {mutation.isError && <span className="font-semibold text-attention-text">Couldn't save the goal. Try again.</span>}
            {mutation.isSuccess && <span className="font-semibold text-good-text">Goal added.</span>}
          </span>
        </div>
      </form>

    </Card>
  )
}
