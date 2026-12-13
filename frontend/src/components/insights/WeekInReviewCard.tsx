/* 0.12.2 RWR-05: "Week in review" on Insights. The latest automatic weekly review (written
   by the coach on the review day, or with Run now), its dates, and up to 8 earlier ones. */

import { useState } from 'react'
import { Link } from 'react-router'
import type { WeeklyReview } from '../../lib/api'
import { formatDay, formatShortDate } from '../../lib/dates'
import { useChat } from '../coach/ChatProvider'
import { Card, CardHead, EmptyState, WhyDisabled } from '../ui'
import { splitReview, useWeekly, useWeeklyRun } from '../weekly/useWeekly'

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

export function WeekInReviewCard() {
  const weekly = useWeekly()
  const run = useWeeklyRun()
  const { prefill } = useChat()
  const [showPrevious, setShowPrevious] = useState(false)
  const data = weekly.data
  if (weekly.isError || !data) return null
  const latest = data.latest
  const writing = data.running || run.isPending
  const why = !data.coach_enabled
    ? 'The coach is turned off on this server.'
    : data.manual_runs_left === 0
      ? 'Run now works 3 times a day. Try again tomorrow.'
      : null

  const runButton = (
    <WhyDisabled reason={why} wrapperClassName="inline-flex">
      <button
        type="button"
        disabled={writing || why !== null}
        onClick={() => run.mutate()}
        className="min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2 disabled:opacity-60"
      >
        {writing ? 'Writing…' : latest ? 'Run now' : 'Write one now'}
      </button>
    </WhyDisabled>
  )

  return (
    <Card as="section" aria-labelledby="week-review-h" className="mb-5 @[704px]:mb-6" data-testid="week-in-review">
      <CardHead id="week-review-h" title="Week in review" aside={latest ? weekRange(latest) : undefined} />
      {latest ? (
        <>
          <ReviewBody review={latest} />
          <p className="m-0 mt-3 text-sm text-fg-muted">
            Compared with the 7 days before. Next one on {formatDay(data.next_review_day)}
            {data.enabled ? '' : ' (automatic reviews are off; Run now still works)'}.
          </p>
        </>
      ) : (
        <EmptyState title={writing ? 'Writing your first weekly review…' : 'No weekly review yet.'} icon="chat">
          {data.enabled
            ? `The coach writes one every ${data.day_name} morning, after your sleep syncs. Or write one now for the last 7 days.`
            : 'Automatic reviews are off in Settings. You can still write one now for the last 7 days.'}
        </EmptyState>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {runButton}
        {latest && (
          <button
            type="button"
            onClick={() => prefill(`Let's talk about my weekly review (${weekRange(latest)}):\n\n${latest.text}`)}
            className="min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2"
          >
            Discuss in chat
          </button>
        )}
        <Link to="/settings#sec-coach" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-main-text underline underline-offset-2">
          Review settings
        </Link>
      </div>
      {run.isError && (
        <p role="alert" className="m-0 mt-2 text-sm font-semibold text-warn-text">
          {run.error.message}
        </p>
      )}
      {data.previous.length > 0 && (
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
