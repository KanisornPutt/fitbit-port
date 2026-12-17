/* 0.12.2 RWR-07: Settings -> Coach -> Weekly review. The switch for the automatic review,
   the review day (Sunday by default) and Run now, with a status line like the digest's. */

import type { WeeklyState } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { TypingDots, formatElapsed, useElapsedSeconds } from '../coach/CoachWriting'
import { WhyDisabled } from '../ui'
import { useWeekly, useWeeklyRun, useWeeklySettings } from '../weekly/useWeekly'
import { ZoneRow } from './Zones'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function weeklyLine(d: WeeklyState, now: Date = new Date()): string {
  if (!d.coach_enabled) return 'Coach is disabled on this server'
  if (d.running) return 'Writing a review now…'
  const ran = d.last_run_at ? new Date(d.last_run_at) : null
  if (d.last_status === 'failed' && ran && ran.toDateString() === now.toDateString())
    return "Today's try didn't work. It tries again after the next sync."
  if (!d.enabled) return 'Automatic reviews are off'
  return `Next on ${formatDay(d.next_review_day)}`
}

export function WeeklyReviewSettings({ Switch }: { Switch: (p: { labelId: string; helpId: string; on: boolean; disabled: boolean; why: string | null; onToggle: () => void }) => React.ReactNode }) {
  const weekly = useWeekly()
  const save = useWeeklySettings()
  const run = useWeeklyRun()
  const d = weekly.data
  const elapsed = useElapsedSeconds(d?.running ? d.running_since : null)
  if (!d) return null
  const why = d.coach_enabled ? null : 'The coach is turned off on this server.'
  const disabled = save.isPending
  const runWhy = why ?? (d.manual_runs_left === 0 ? 'Run now works 3 times a day. Try again tomorrow.' : null)
  return (
    <>
      <ZoneRow
        className="mt-5 flex items-start justify-between gap-4"
        rightClassName="@[640px]:justify-items-start"
        left={
          <div className="min-w-0">
            <div id="coach-weekly-label" className="font-semibold">
              Weekly review
            </div>
            <p id="coach-weekly-help" className="m-0 mt-1 text-sm text-fg-muted">
              On the review day, after that morning's sleep syncs, the coach writes a review of the last 7 days against the
              week before. It shows on Insights. One call a week, with the morning digest's model.
            </p>
            <p className="m-0 mt-2 text-sm font-semibold" aria-live="polite">
              {d.running && d.coach_enabled ? (
                <span className="inline-flex items-center gap-2">
                  <TypingDots />
                  {weeklyLine(d)}
                  {/* aria-hidden: inside the live region, a ticking time would be read out every second */}
                  {elapsed !== null && <span aria-hidden="true" className="-ml-1 tabular-nums">· {formatElapsed(elapsed)}</span>}
                </span>
              ) : (
                weeklyLine(d)
              )}
            </p>
          </div>
        }
        right={
          <Switch
            labelId="coach-weekly-label"
            helpId="coach-weekly-help"
            on={d.coach_enabled && d.enabled}
            disabled={disabled || !d.coach_enabled}
            why={why}
            onToggle={() => save.mutate({ enabled: !d.enabled })}
          />
        }
      />
      <ZoneRow
        className="mt-5"
        left={
          <>
            <label htmlFor="coach-weekly-day" className="font-semibold">
              Review day
            </label>
            <p id="coach-weekly-day-help" className="m-0 mt-1 text-sm text-fg-muted">
              The review covers the 7 days ending the day before. Run now writes one for the last 7 days on any day, up to 3
              times a day.
            </p>
          </>
        }
        right={
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              id="coach-weekly-day"
              aria-describedby="coach-weekly-day-help"
              value={d.day}
              disabled={disabled || !d.coach_enabled}
              onChange={(e) => save.mutate({ day: Number(e.target.value) })}
              className="min-h-11 rounded-xl border border-rule-strong bg-surface px-3 font-semibold disabled:opacity-50"
            >
              {DAYS.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
            <WhyDisabled reason={runWhy} wrapperClassName="inline-flex">
              <button
                type="button"
                disabled={d.running || run.isPending || runWhy !== null}
                onClick={() => run.mutate()}
                className="min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2 disabled:opacity-60"
              >
                {d.running || run.isPending ? 'Writing…' : 'Run now'}
              </button>
            </WhyDisabled>
          </div>
        }
      />
      {(save.isError || run.isError) && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {(save.error ?? run.error)?.message}
        </p>
      )}
    </>
  )
}
