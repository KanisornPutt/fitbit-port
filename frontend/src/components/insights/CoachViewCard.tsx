/* Coach's view on Insights (R4-22, merged with the 0.12.2 weekly review, RWR-05): the coach's
   one card on the page. Top: the latest automatic weekly review (written on the review day,
   or with Run now) with Run now, Discuss in chat and up to 8 earlier weeks. Below: the latest
   pattern you chose to keep (an `insight` note) and how the last 30 days of tries went. On a
   server without the automatic review it falls back to "Ask the coach for a weekly review". */

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { type WeeklyReview, fetchCoachNotes } from '../../lib/api'
import { formatDay, formatShortDate, formatWrittenAt } from '../../lib/dates'
import { useChat } from '../coach/ChatProvider'
import {
  TypingDots,
  WritingSkeleton,
  formatElapsed,
  progressFraction,
  takingLonger,
  usualLabel,
  useElapsedSeconds,
} from '../coach/CoachWriting'
import { Card, CardHead, EmptyState, WhyDisabled } from '../ui'
import { plural } from '../../lib/format'
import { splitReview, useWeekly, useWeeklyRun } from '../weekly/useWeekly'
import { SOURCE_LABEL, TRIES_WINDOW_DAYS, WEEKLY_REVIEW_PROMPT, summarizeTries } from './coachView'

export function weekRange(r: Pick<WeeklyReview, 'start' | 'end'>): string {
  return `${formatShortDate(r.start)} – ${formatShortDate(r.end)}`
}

function ReviewBody({ review }: { review: WeeklyReview }) {
  const { recap, lines } = splitReview(review.text)
  const next = lines.findIndex((l) => /^next week:/i.test(l))
  return (
    <div>
      {recap && <p className="m-0 text-base leading-relaxed">{recap}</p>}
      {lines.length > 0 && (
        <ul className="m-0 mt-3 grid gap-1.5 pl-[18px]">
          {lines.map((l, i) =>
            i === next ? (
              <li key={i} className="font-semibold">
                {l}
              </li>
            ) : (
              <li key={i}>{l}</li>
            ),
          )}
        </ul>
      )}
    </div>
  )
}

export function CoachViewCard() {
  const weekly = useWeekly()
  const run = useWeeklyRun()
  const { prefill } = useChat()
  const notesQuery = useQuery({ queryKey: ['coach', 'notes', 'insights'], queryFn: () => fetchCoachNotes(100) })
  const [showPrevious, setShowPrevious] = useState(false)

  const data = weekly.data // undefined on an older server: no automatic review there
  const latest = data?.latest ?? null
  const writing = !!data?.running || run.isPending
  const elapsed = useElapsedSeconds(writing ? data?.running_since : null)
  const usual = data?.usual_seconds ?? null
  const notes = notesQuery.data?.notes ?? []
  const insight = notes.find((n) => n.kind === 'insight')
  const tries = summarizeTries(notes)
  const anyTries = tries.done + tries.skipped + tries.noAnswer > 0
  const why = !data
    ? null
    : !data.coach_enabled
      ? 'The coach is turned off on this server.'
      : data.manual_runs_left === 0
        ? 'Run now works 3 times a day. Try again tomorrow.'
        : null

  const button = 'min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2 disabled:opacity-60'

  return (
    <Card as="section" aria-labelledby="coach-view-h" className="mb-5 @[704px]:mb-6" data-testid="coach-view">
      <CardHead id="coach-view-h" title="Coach's view" aside={latest ? `Week of ${weekRange(latest)}` : undefined} />
      {writing && (
        <div className="-mt-1 mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-main-text uppercase">
          Coach
          <TypingDots className="ml-1" />
        </div>
      )}

      {/* The week: the automatic weekly review (0.12.2 Part B). */}
      {data &&
        (latest ? (
          <section aria-label={`Week in review, ${weekRange(latest)}`}>
            <div className={writing ? 'fp-breathe-old' : undefined}>
              <ReviewBody review={latest} />
            </div>
            <p className="m-0 mt-3 text-sm text-fg-muted" data-testid="review-meta">
              {formatWrittenAt(latest.created_at) && <>Written {formatWrittenAt(latest.created_at)}. </>}
              Compared with the 7 days before. Next one on {formatDay(data.next_review_day)}
              {data.enabled ? '' : ' (automatic reviews are off; Run now still works)'}.
            </p>
          </section>
        ) : (
          writing ? (
            <WritingSkeleton />
          ) : (
            <EmptyState title="No weekly review yet." icon="chat">
              {data.enabled
                ? `The coach writes one every ${data.day_name} morning, after your sleep syncs. Or write one now for the last 7 days.`
                : 'Automatic reviews are off in Settings. You can still write one now for the last 7 days.'}
            </EmptyState>
          )
        ))}

      {data && (
        <p role="status" className="m-0 mt-2 text-sm font-semibold empty:hidden" data-testid="review-status">
          {writing ? (
            <span className="text-main-text">Writing a review of the last 7 days…</span>
          ) : data.last_status === 'failed' && data.last_run_at ? (
            <span className="text-warn-text">The last try, {formatWrittenAt(data.last_run_at)}, didn't finish. Run now to try again.</span>
          ) : null}
        </p>
      )}

      {data && writing && elapsed !== null && (
        <div data-testid="review-time">
          <p className="m-0 mt-1 text-sm text-fg-muted tabular-nums">
            {formatElapsed(elapsed)} so far · {usualLabel(usual)} · you can leave this page, it keeps going
            {takingLonger(elapsed, usual) && ' · taking longer than usual, still working'}
          </p>
          <div aria-hidden="true" className="mt-2 h-[3px] overflow-hidden rounded-full bg-track">
            <div
              data-testid="review-bar"
              className="h-full origin-left bg-main transition-transform duration-1000 ease-linear"
              style={{ transform: `scaleX(${progressFraction(elapsed, usual)})` }}
            />
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {data ? (
          <WhyDisabled reason={why} wrapperClassName="inline-flex">
            <button type="button" disabled={writing || why !== null} onClick={() => run.mutate()} className={button}>
              {writing ? 'Writing…' : latest ? 'Run now' : 'Write one now'}
            </button>
          </WhyDisabled>
        ) : (
          <button type="button" onClick={() => prefill(WEEKLY_REVIEW_PROMPT)} className={button}>
            Ask the coach for a weekly review
          </button>
        )}
        {latest && (
          <button
            type="button"
            onClick={() => prefill(`Let's talk about my weekly review (${weekRange(latest)}):\n\n${latest.text}`)}
            className={button}
          >
            Discuss in chat
          </button>
        )}
        {data && (
          <Link to="/settings#sec-coach" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-main-text underline underline-offset-2">
            Review settings
          </Link>
        )}
      </div>
      {run.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {run.error.message}
        </p>
      )}

      {/* Across weeks: the latest pattern you chose to keep (R4-22), and the tries tally. */}
      <div className="mt-4 grid gap-4 border-t border-border pt-4 @[704px]:grid-cols-[2fr_1fr] @[704px]:gap-8">
        <section aria-labelledby="coach-pattern-h">
          <h3 id="coach-pattern-h" className="mb-1.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
            Pattern to keep in mind
          </h3>
          {notesQuery.isError ? (
            <p className="m-0 text-attention-text" role="alert">
              Couldn't load the coach's notes. Check that the backend is running, then reload.
            </p>
          ) : insight ? (
            <>
              <p className="m-0 leading-relaxed">{insight.note}</p>
              <p className="m-0 mt-1 text-sm text-fg-muted">
                <span className="tabular-nums">{formatDay(insight.for_date)}</span>
                {insight.source ? ` · from ${SOURCE_LABEL[insight.source] ?? insight.source}` : ''}
              </p>
            </>
          ) : (
            <p className="m-0 text-fg-muted">
              None saved yet. When the coach spots something that holds across weeks, it offers to keep it here; try Discuss in
              chat.
            </p>
          )}
        </section>
        <section aria-labelledby="coach-tries-h">
          <h3 id="coach-tries-h" className="mb-1.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">
            Things to try · last {TRIES_WINDOW_DAYS} days
          </h3>
          {anyTries ? (
            <p className="m-0 tabular-nums">
              {tries.done} done · {tries.skipped} skipped · {tries.noAnswer} no answer
            </p>
          ) : (
            <p className="m-0 text-fg-muted">No tries in the last {plural(TRIES_WINDOW_DAYS, 'day')} yet.</p>
          )}
        </section>
      </div>

      {data && data.previous.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <button
            type="button"
            aria-expanded={showPrevious}
            onClick={() => setShowPrevious((v) => !v)}
            className="min-h-11 font-semibold text-main-text"
          >
            {showPrevious ? 'Hide previous weeks' : `Previous weeks (${data.previous.length})`}
          </button>
          {showPrevious && (
            <ol className="m-0 mt-2 grid list-none gap-5 p-0">
              {data.previous.map((r) => (
                <li key={r.id}>
                  <h3 className="m-0 mb-1.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{weekRange(r)}</h3>
                  <ReviewBody review={r} />
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Card>
  )
}

/** RWR-06: Today's one line, on the review day once that week's review is written. */
export function WeeklyReadyLine() {
  const weekly = useWeekly()
  const d = weekly.data
  if (!d || !d.is_review_day || !d.latest) return null
  const ranToday = d.latest.end === addDaysIso(d.next_review_day, -1)
  if (!ranToday) return null
  return (
    <p data-testid="weekly-ready" className="m-0 mt-3 text-sm text-fg-muted">
      Your weekly review is ready.{' '}
      <Link to="/insights" className="inline-flex min-h-11 items-center font-semibold text-main-text underline underline-offset-2">
        Read it on Insights
      </Link>
    </p>
  )
}

function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
