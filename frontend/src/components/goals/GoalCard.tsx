/* One goal: metric name + status pill, a progress ring in the metric's
   colour, the current value against the target, and the last 14 days.
   "Met"/"to go" follow the backend's direction-aware `met`; today's
   still-filling total is "In progress", never a verdict. */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { MetricSummary } from '../../lib/api'
import { METRIC_COLOR } from '../../lib/chart'
import { formatDay, formatShortDate } from '../../lib/dates'
import { formatDurationWords, weeklyToDaily } from '../../lib/duration'
import { plural } from '../../lib/format'
import { CountUp, Skeleton } from '../Motion'
import { drawProps, useInnerMotion } from '../../lib/motion'
import { Button, Card, Metric, ProgressRing, StatusPill } from '../ui'
import { type GoalFull, type PastWeek, deleteGoal, isEveryDayTime, isHabitGoal, isTimeGoal, isTotalWeekly, updateGoal } from './goalApi'
import { DurationTarget } from './DurationTarget'
import { GoalHistory } from './GoalHistory'
import { GoalIcon } from './GoalIcon'
import { formatGoalValue, goalKind, goalTitle, historyStats, maxTarget, metaForGoal, targetProblem } from './goalMeta'
import { DaysPerWeek, TimeTarget } from './HabitFields'
import { HabitBody } from './HabitBody'
import { PastWeeks } from './PastWeeks'
import { WeekNav, WeekTabs } from './WeekTabs'
import { WeeklyProgress } from './WeeklyProgress'

/** Compact icon button with a 44 px hit area (the visible chip is 28 px). */
function MoveButton({ id, dir, label, onClick }: { id: string; dir: 'up' | 'down'; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      id={id}
      onClick={onClick}
      aria-label={`Move ${label} ${dir}`}
      title={`Move ${dir}`}
      className="group grid h-11 w-11 place-items-center rounded-full text-fg-muted hover:text-fg"
    >
      <span className="grid h-7 w-7 place-items-center rounded-full border border-border group-hover:border-rule-strong">
        <GoalIcon name={dir === 'up' ? 'chevron-up' : 'chevron-down'} size={16} />
      </span>
    </button>
  )
}

/** RM-07c: a check mark that draws in once the first time a goal is shown met on a page's first view. */
function MetCheck() {
  const draw = drawProps(useInnerMotion())
  return (
    <span aria-hidden="true" className="absolute -top-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-good-bg text-good-text">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" {...draw} />
      </svg>
    </span>
  )
}

export function GoalCard({
  goal,
  history,
  historyLoading,
  todayKey,
  onMove,
  levers,
}: {
  goal: GoalFull
  history?: MetricSummary
  historyLoading?: boolean
  todayKey: string
  /** Reorder controls: omitted when there is nothing to move past (a single goal). */
  onMove?: { up: (() => void) | null; down: (() => void) | null }
  /** The sleep card's "Your levers: bed by 11 PM" line, when a bed or wake goal exists. */
  levers?: string | null
}) {
  const meta = metaForGoal(goal)
  const title = goalTitle(goal)
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view')
  const [draft, setDraft] = useState(String(goal.target))
  const [error, setError] = useState<string | null>(null)
  const invalid = error !== null
  const weekly = isTotalWeekly(goal)
  // An every-day bedtime / wake time goal (RD-03) uses the habit card too, with no weeks.
  const everyDayTime = isEveryDayTime(goal)
  const habit = isHabitGoal(goal) || everyDayTime
  const time = isTimeGoal(goal)
  // Days (nights) a week: only goals already judged that way have it; the kind itself never changes here.
  const hasDays = goal.days_per_week != null
  const [days, setDays] = useState<number>(goal.days_per_week ?? 5)
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['goals'] })
    queryClient.invalidateQueries({ queryKey: ['sleep'] })
  }
  const save = useMutation({
    mutationFn: updateGoal,
    onSuccess: () => {
      setMode('view')
      refresh()
    },
  })
  const remove = useMutation({ mutationFn: deleteGoal, onSuccess: refresh })

  function submitEdit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = draft === '' && time ? NaN : Number(draft)
    const problem = draft || time ? targetProblem(meta, parsed) : targetProblem(meta, 0)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    const changed = hasDays && goal.days_per_week !== days
    save.mutate(changed ? { id: goal.id, target: parsed, days_per_week: days } : { id: goal.id, target: parsed })
  }
  const color = METRIC_COLOR[meta.family]
  // RG-10: the sleep goal shows time in bed next to time asleep (judging stays on asleep).
  const sleep = goal.metric === 'sleep_minutes_per_night'
  const inBed = sleep ? (history?.points.find((p) => p.date === goal.current_date)?.in_bed_minutes ?? null) : null
  const inBedLine =
    sleep && inBed !== null && goal.current !== null ? (
      <div className="mt-0.5 text-sm text-fg-muted tabular-nums">
        {formatGoalValue(meta, goal.current)} asleep · {formatGoalValue(meta, inBed)} in bed
      </div>
    ) : null
  const leversNote = sleep && levers ? <p className="m-0 text-sm text-fg-muted">{levers}</p> : null
  // 0.12.2: weekly goals switch between this week and the last 8 weeks, like the Night / Nap
  // tabs. In "Last weeks" a tapped week shows its 7 days; the newest past week is picked first.
  const [weekTab, setWeekTab] = useState<'this' | 'weeks'>('this')
  const pastWeeks: PastWeek[] = weekly ? ((goal.past_weeks ?? []) as PastWeek[]) : []
  const [picked, setPicked] = useState<number | null>(null)
  const weekIndex = picked ?? pastWeeks.length - 1
  const pastWeek = weekTab === 'weeks' ? pastWeeks[weekIndex] : undefined
  const weekName = pastWeek ? `the week of ${formatShortDate(pastWeek.start)}` : undefined
  const shown: GoalFull = pastWeek
    ? {
        ...goal,
        current: pastWeek.total,
        progress: pastWeek.total === null || !goal.target ? null : Math.min(1, pastWeek.total / goal.target),
        met: pastWeek.met,
        in_progress: false,
        current_date: pastWeek.end,
        daily: pastWeek.daily,
      }
    : goal
  const hasData = shown.current !== null && shown.progress !== null
  const lower = goal.direction === 'lower'
  const fmt = (v: number) => formatGoalValue(meta, v)
  const gap = hasData ? Math.abs((shown.current as number) - goal.target) : 0

  let pill: React.ReactNode
  if (habit) {
    pill = !hasData && !goal.hits ? <StatusPill status="neutral">No data yet</StatusPill> : goal.met ? <StatusPill status="good">Met</StatusPill> : goal.in_progress ? <StatusPill status="info">In progress</StatusPill> : <StatusPill status="neutral">Not met</StatusPill>
  } else if (!hasData) pill = <StatusPill status="neutral">No data yet</StatusPill>
  else if (shown.met) pill = <StatusPill status="good">Met</StatusPill>
  else if (shown.in_progress) pill = <StatusPill status="info">In progress</StatusPill>
  else
    pill = (
      <StatusPill status="neutral" icon={lower ? 'up' : 'down'}>
        {lower ? `${fmt(gap)} ${meta.unit} above` : pastWeek ? `${fmt(gap)} short` : `${fmt(gap)} to go`}
      </StatusPill>
    )

  const stats =
    !weekly &&
    !time &&
    history && history.points.length > 0
      ? historyStats(history.points, goal.target, goal.direction, todayKey, todayKey, meta.accumulates)
      : null

  return (
    <Card as="article" className="@container grid grid-cols-[minmax(0,1fr)] gap-5" aria-labelledby={`goal-${goal.id}`}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`goal-${goal.id}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-heading text-[1.25rem] leading-tight font-bold">
          <span className="grid h-9 w-9 place-items-center rounded-full" style={{ background: color.band, color: color.text }}>
            <GoalIcon name={meta.icon} size={20} />
          </span>
          <span className="min-w-0">{title}</span>
          {meta.note && <span className="text-sm font-normal text-fg-muted">· {meta.note}</span>}
        </h2>
        <div data-testid="goal-actions" className="flex min-w-0 flex-wrap items-center gap-2">
          {onMove && (
            <div role="group" aria-label={`Reorder ${title} goal`} className="flex items-center">
              {onMove.up && <MoveButton id={`goal-${goal.id}-up`} dir="up" label={title} onClick={onMove.up} />}
              {onMove.down && <MoveButton id={`goal-${goal.id}-down`} dir="down" label={title} onClick={onMove.down} />}
            </div>
          )}
          {pill}
          {mode === 'view' && (
            <>
              {!goal.follow_target && (
              <button
                type="button"
                onClick={() => {
                  setDraft(String(goal.target))
                  setDays(goal.days_per_week ?? 5)
                  setError(null)
                  save.reset()
                  setMode('edit')
                }}
                aria-label={`Edit ${title} goal`}
                className="min-h-11 rounded-full border border-border px-3.5 text-sm font-semibold text-fg hover:border-rule-strong"
              >
                Edit
              </button>
              )}
              <button
                type="button"
                onClick={() => {
                  remove.reset()
                  setMode('delete')
                }}
                aria-label={`Delete ${title} goal`}
                className="min-h-11 rounded-full border border-border px-3.5 text-sm font-semibold text-fg hover:border-rule-strong"
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {mode === 'edit' && (
        <form onSubmit={submitEdit} className="flex flex-wrap items-center gap-3 rounded-[14px] bg-surface-2 p-3">
          {time ? (
            <TimeTarget
              legend={goal.metric === 'bedtime' ? 'Bed by' : 'Up by'}
              minutes={draft === '' ? NaN : Number(draft)}
              suggestions={meta.suggestions}
              invalid={invalid}
              onChange={(m) => {
                setDraft(Number.isNaN(m) ? '' : String(m))
                setError(null)
              }}
            />
          ) : meta.duration ? (
            <DurationTarget
              legend="New target"
              minutes={Number(draft) || 0}
              weekly={meta.period === 'week'}
              maxMinutes={maxTarget(meta) as number}
              invalid={invalid}
              onChange={(m) => {
                setDraft(String(m))
                setError(null)
              }}
            />
          ) : (
            <>
              <label htmlFor={`goal-${goal.id}-target`} className="text-sm font-semibold text-fg-muted">
                New target ({meta.unit})
              </label>
              <input
                id={`goal-${goal.id}-target`}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-invalid={invalid || undefined}
                className="min-h-11 w-32 rounded-[10px] border border-border bg-surface px-3 font-heading text-lg font-bold tabular-nums text-fg"
              />
            </>
          )}
          {hasDays && <DaysPerWeek value={days} onChange={setDays} noun={time ? 'nights' : 'days'} />}
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
          <button type="button" onClick={() => setMode('view')} className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg">
            Cancel
          </button>
          <span aria-live="polite" className="text-sm font-semibold text-attention-text">
            {error}
            {save.isError && "Couldn't save the goal. Try again."}
          </span>
        </form>
      )}

      {mode === 'delete' && (
        <div role="alertdialog" aria-label={`Delete ${title} goal?`} className="flex flex-wrap items-center gap-3 rounded-[14px] bg-surface-2 p-3">
          <span className="text-[0.9375rem] font-semibold text-fg">Delete this {meta.label.toLowerCase()} goal ({time ? (goal.metric === 'bedtime' ? 'by ' : 'by ') : ''}{fmt(goal.target)}{weekly ? ' a week' : everyDayTime ? ' every night' : habit ? `, ${goal.needed} ${time ? 'nights' : 'days'} a week` : goalKind(goal) === 'every_day' ? ' every day' : ''})? This can't be undone.</span>
          <Button type="button" disabled={remove.isPending} onClick={() => remove.mutate(goal.id)}>
            {remove.isPending ? 'Deleting…' : 'Delete goal'}
          </Button>
          <button type="button" onClick={() => setMode('view')} className="min-h-11 rounded-full px-3.5 text-sm font-semibold text-fg-muted hover:text-fg">
            Keep it
          </button>
          <span aria-live="polite" className="text-sm font-semibold text-attention-text">
            {remove.isError && "Couldn't delete the goal. Try again."}
          </span>
        </div>
      )}

      {habit ? (
        <HabitBody goal={goal} meta={meta} stats={stats} historyLoading={historyLoading} todayKey={todayKey} extraLine={inBedLine} />
      ) : (
      <div className="grid grid-cols-1 items-center gap-5 @lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @lg:gap-7">
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <ProgressRing
              progress={shown.progress ?? 0}
              size={92}
              stroke={9}
              color={color.fill}
              label={
                <span className="text-lg">
                  {hasData ? <CountUp value={Math.round((shown.progress ?? 0) * 100)} format={(n) => `${Math.round(n)}%`} /> : '—'}
                </span>
              }
            />
            {hasData && shown.met && <MetCheck />}
          </div>
          <div className="min-w-0">
            <div>
              <Metric className="text-[2rem]">{hasData ? <CountUp value={shown.current as number} format={fmt} /> : '—'}</Metric>
              {!meta.duration && <span className="ml-1 text-sm text-fg-muted">{meta.unit}</span>}
            </div>
            <div className="mt-1 text-sm text-fg-muted">
              target <b className="font-semibold text-fg">{fmt(goal.target)}</b>{weekly && ' a week'}
              {goal.follow_target && ' · follows your weekly target'}
              {weekly && meta.duration && ` · about ${formatDurationWords(weeklyToDaily(goal.target))} a day`}
              {lower && ' · lower is better'}
            </div>
            {inBedLine}
            {hasData && shown.current_date && (
              <div className="mt-0.5 text-sm text-fg-muted">
                {weekly ? (pastWeek ? `${formatShortDate(pastWeek.start)} – ${formatShortDate(pastWeek.end)}` : 'This week so far') : goal.in_progress ? 'Today so far' : formatDay(shown.current_date)}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0">
          {weekly ? (
            <>
              {pastWeeks.length > 0 && <WeekTabs value={weekTab} onChange={setWeekTab} />}
              {pastWeek && (
                <>
                  <PastWeeks
                    weeks={pastWeeks}
                    thisWeek={{ start: goal.period_start ?? goal.daily![0].date, total: goal.current ?? null }}
                    target={goal.target}
                    unit={meta.unit}
                    family={meta.family}
                    duration={meta.duration}
                    selected={weekIndex}
                    onSelect={setPicked}
                    onThisWeek={() => setWeekTab('this')}
                  />
                  <WeekNav
                    index={weekIndex}
                    count={pastWeeks.length}
                    label={`${formatShortDate(pastWeek.start)} – ${formatShortDate(pastWeek.end)}`}
                    onPick={setPicked}
                    onThisWeek={() => setWeekTab('this')}
                  />
                </>
              )}
              <WeeklyProgress
                daily={shown.daily!}
                target={goal.target}
                unit={meta.unit}
                family={meta.family}
                todayKey={pastWeek ? '9999-12-31' : todayKey}
                duration={meta.duration}
                week={weekName}
              />
            </>
          ) : stats ? (
            <>
              <GoalHistory
                stats={stats}
                target={goal.target}
                family={meta.family}
                unit={meta.unit}
                digits={meta.digits}
                duration={meta.duration}
                zeroBased={meta.accumulates}
              />
              <p className="m-0 mt-2 text-sm text-fg-muted">
                Met on <b className="font-semibold text-fg">{stats.met} of {plural(stats.judged, 'day')}</b>
                {' · '}
                {stats.streak > 0 ? (
                  <b className="font-semibold text-good-text">{stats.streak}-day streak</b>
                ) : (
                  'no current streak'
                )}
              </p>
            </>
          ) : historyLoading ? (
            <>
              <p className="sr-only" role="status">
                Loading the last 14 days…
              </p>
              <Skeleton className="h-24 w-full" />
            </>
          ) : (
            <p className="m-0 text-sm text-fg-muted">
              {hasData
                ? 'No history in the last 14 days.'
                : 'No synced data yet for this metric. It fills in after the next sync.'}
            </p>
          )}
        </div>
      </div>
      )}
      {leversNote}
    </Card>
  )
}
