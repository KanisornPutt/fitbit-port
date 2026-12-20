/* Add-goal flow: pick a metric from icon chips, then a target with its unit,
   suggested round numbers and your own 28-day average as a starting point.
   The kind comes first (every day / days a week, or weekly total / days a week):
   a metric can have one goal of each kind, and a kind you already have is
   disabled (edit it from its card). */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { type Goal, type GoalKind, createGoal } from '../../lib/api'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDurationWords } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { Button, Card } from '../ui'
import { fetchGoalSeries } from './goalApi'
import { DurationTarget } from './DurationTarget'
import { GoalIcon } from './GoalIcon'
import { DaysPerWeek, KindChoice, TimeTarget } from './HabitFields'
import { GOAL_METRICS, KIND_LABEL, LOWER_IS_BETTER, formatGoalValue, goalKind, kindChoices, maxTarget, metaFor, seriesMetric, targetProblem } from './goalMeta'

export function AddGoal({ existing, emphasised = false }: { existing: Goal[]; emphasised?: boolean }) {
  const queryClient = useQueryClient()
  const id = useId()
  const takenOf = (m: string) => existing.filter((g) => g.metric === m).map((g) => goalKind(g))
  // The first free kind of a metric (null when it offers no choice), or undefined when every kind is taken.
  const firstFree = (m: string): GoalKind | null | undefined => {
    const c = kindChoices(m)
    const taken = takenOf(m)
    if (!c) return taken.length ? undefined : null
    return c.find((k) => !taken.includes(k))
  }
  /** The metric tile's note: "Goal set", or for a metric with two kinds "1 of 2 set" / "Both set". */
  const setLabel = (m: string): string | null => {
    const n = takenOf(m).length
    if (!n) return null
    const c = kindChoices(m)
    if (!c) return 'Goal set'
    return n >= c.length ? 'Both set' : `${n} of ${c.length} set`
  }
  // Open on the first metric that still has room for a goal.
  const [metric, setMetric] = useState(() => (GOAL_METRICS.find((m) => firstFree(m.metric) !== undefined) ?? GOAL_METRICS[0]).metric)
  const choices = kindChoices(metric)
  const takenKinds = takenOf(metric)
  const [chosen, setChosen] = useState<GoalKind>(() => firstFree(metric) ?? 'every_day')
  // The kind in use: the chosen one when this metric offers a choice, else none.
  const kind: GoalKind | null = choices ? (choices.includes(chosen) ? chosen : choices[0]) : null
  const daysAWeek = kind === 'days_a_week'
  const nightsAWeek = kind === 'nights_a_week'
  const meta = metaFor(metric, daysAWeek)
  const [target, setTarget] = useState(() => String(meta.suggestions[1] ?? ''))
  const [error, setError] = useState<string | null>(null)
  const invalid = error !== null
  const isTime = meta.kind === 'time'
  // D-C7: a heart-load goal follows your weekly target (default), or is a number you set.
  const isHeart = metric === 'heart_load'
  const [follow, setFollow] = useState(true)
  const following = isHeart && follow
  // Days (nights) a week: used by time goals and by the days-a-week kind.
  const [days, setDays] = useState(5)
  const seriesKey = seriesMetric({ metric, days_per_week: daysAWeek ? days : null })

  const avg = useQuery({
    queryKey: ['goalSeries', seriesKey, 28],
    queryFn: () => fetchGoalSeries(seriesKey, 28),
    staleTime: 300_000,
    enabled: !isTime && !isHeart,
  })
  // A weekly total compares against a weekly figure: the daily average x 7.
  const avgDaily = avg.data?.avg_28d ?? null
  const avg28 = avgDaily === null ? null : meta.period === 'week' ? avgDaily * 7 : avgDaily

  const mutation = useMutation({
    mutationFn: createGoal,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['goals'] }),
  })

  function pick(next: string) {
    // Land on a kind that is still free for this metric.
    const nextChoices = kindChoices(next)
    const taken = existing.filter((g) => g.metric === next).map((g) => goalKind(g))
    const nextKind = nextChoices ? (nextChoices.find((k) => !taken.includes(k)) ?? nextChoices[0]) : 'every_day'
    setMetric(next)
    setChosen(nextKind)
    setTarget(String(metaFor(next, nextKind === 'days_a_week').suggestions[1] ?? ''))
    setDays(5)
    setError(null)
    mutation.reset()
  }

  function pickKind(next: GoalKind) {
    setChosen(next)
    setTarget(String(metaFor(metric, next === 'days_a_week').suggestions[1] ?? ''))
    setError(null)
    mutation.reset()
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (following) {
      setError(null)
      mutation.mutate({ metric, follow_target: true })
      return
    }
    const parsed = target === '' && isTime ? NaN : Number(target)
    const problem = target || isTime ? targetProblem(meta, parsed) : targetProblem(meta, 0)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    mutation.mutate(nightsAWeek || daysAWeek ? { metric, target: parsed, days_per_week: days } : { metric, target: parsed })
  }

  const kindTaken = (kind !== null && takenKinds.includes(kind)) || (isHeart && takenKinds.length > 0)
  const step = choices ? 3 : 2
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
                    {setLabel(m.metric) && <span className="block text-xs font-medium text-fg-muted">{setLabel(m.metric)}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <div className="grid min-w-0 grid-cols-1 gap-5">
          {choices && (
            <KindChoice
              legend="2 · How often"
              options={choices.map((k) => ({ kind: k, label: KIND_LABEL[k] }))}
              value={kind as string}
              taken={takenKinds}
              onChange={(k) => pickKind(k as GoalKind)}
            />
          )}
          <div className="grid min-w-0 grid-cols-1 gap-2.5">
          {isHeart && (
            <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{step} · Weekly target</legend>
              <div role="group" aria-label="Weekly heart-load target" className="flex flex-wrap gap-2">
                {[
                  { on: true, label: 'Follow my target' },
                  { on: false, label: 'A number' },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={follow === o.on}
                    onClick={() => {
                      setFollow(o.on)
                      setError(null)
                      mutation.reset()
                    }}
                    className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${follow === o.on ? 'border-main-text bg-main-tint text-fg' : 'border-border bg-surface text-fg'}`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {following ? null : isTime ? (
            <TimeTarget
              legend={`${step} · ${metric === 'bedtime' ? 'Bed by' : 'Up by'}`}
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
              legend={`${step} · ${meta.period === 'week' ? 'Weekly' : 'Daily'} target`}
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
                {step} · {meta.period === 'week' ? 'Weekly' : 'Daily'} target ({meta.unit})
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
          {!isTime && !following && (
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
          {(nightsAWeek || daysAWeek) && <DaysPerWeek value={days} onChange={setDays} noun={nightsAWeek ? 'nights' : 'days'} />}
          <p id={`${id}-hint`} className="m-0 text-sm text-fg-muted">
            {invalid ? (
              <span className="font-semibold text-attention-text">{error}</span>
            ) : following ? (
              'The goal is your heart-load target: your average week over the previous 4 weeks. It changes each week, and shows after 3 full weeks.'
            ) : isHeart ? (
              'Heart-load weeks usually run from about 150 to 900. Your own target is on the Activity page.'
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
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={mutation.isPending || kindTaken}>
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
