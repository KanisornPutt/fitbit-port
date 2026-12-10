/* R4-22: the coach's view of longer-term patterns, on Insights under the page's coach note.
   Plain data from GET /api/coach/notes: the latest `insight` note, and how the last 30 days of
   "things to try" went (done / skipped / no answer). No model is called here. With no insight
   yet it points to the weekly review. */

import { useQuery } from '@tanstack/react-query'
import { type CoachNote, fetchCoachNotes } from '../../lib/api'
import { formatDay, localDateKey } from '../../lib/dates'
import { plural } from '../../lib/format'
import { Skeleton } from '../Motion'
import { useChat } from '../coach/ChatProvider'
import { Card, CardHead, EmptyState } from '../ui'

export const WEEKLY_REVIEW_PROMPT = 'Do my weekly review'
const WINDOW_DAYS = 30

const SOURCE_LABEL: Record<string, string> = {
  desktop: 'Claude Desktop',
  chat: 'the dashboard chat',
  digest: 'the morning digest',
}

export type TriesSummary = { done: number; skipped: number; noAnswer: number }

/** Tries from the last 30 days, by outcome. Still-open tries (under a week old) are not counted. */
export function summarizeTries(notes: CoachNote[], today: Date = new Date()): TriesSummary {
  const from = new Date(today)
  from.setDate(from.getDate() - WINDOW_DAYS)
  const since = localDateKey(from)
  const out: TriesSummary = { done: 0, skipped: 0, noAnswer: 0 }
  for (const n of notes) {
    if (n.kind !== 'try' || n.for_date < since) continue
    if (n.expired) out.noAnswer += 1
    else if (n.status === 'done') out.done += 1
    else if (n.status === 'skipped') out.skipped += 1
  }
  return out
}

export function CoachInsightCard() {
  const { prefill } = useChat()
  const query = useQuery({ queryKey: ['coach', 'notes', 'insights'], queryFn: () => fetchCoachNotes(100) })
  const notes = query.data?.notes ?? []
  const insight = notes.find((n) => n.kind === 'insight')
  const tries = summarizeTries(notes)
  const anyTries = tries.done + tries.skipped + tries.noAnswer > 0

  return (
    <Card as="section" aria-labelledby="coach-insight-h" className="mb-5 @[704px]:mb-6">
      <CardHead id="coach-insight-h" title="Coach's view" />
      {query.isLoading ? (
        <div className="grid gap-3">
          <p className="sr-only" role="status">
            Loading…
          </p>
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-4/5" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ) : query.isError ? (
        <p className="m-0 text-attention-text" role="alert">
          Couldn't load the coach's notes. Check that the backend is running, then reload.
        </p>
      ) : (
        <div className="grid gap-4">
          {insight ? (
            <div>
              <p className="m-0 text-base leading-relaxed">{insight.note}</p>
              <p className="m-0 mt-1.5 text-sm text-fg-muted">
                <span className="tabular-nums">{formatDay(insight.for_date)}</span>
                {insight.source ? ` · from ${SOURCE_LABEL[insight.source] ?? insight.source}` : ''}
              </p>
            </div>
          ) : (
            <EmptyState
              title="Run a weekly review with the coach to get your first insight."
              icon="chat"
              action={
                <button
                  type="button"
                  onClick={() => prefill(WEEKLY_REVIEW_PROMPT)}
                  className="min-h-11 w-fit rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2"
                >
                  Ask the coach
                </button>
              }
            >
              It spots patterns across weeks, like which habits go with better recovery.
            </EmptyState>
          )}
          <section aria-label="Things to try, last 30 days">
            <h3 className="mb-1.5 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Things to try · last 30 days</h3>
            {anyTries ? (
              <p className="m-0 tabular-nums">
                {tries.done} done · {tries.skipped} skipped · {tries.noAnswer} no answer
              </p>
            ) : (
              <p className="m-0 text-fg-muted">No tries in the last {plural(WINDOW_DAYS, 'day')} yet.</p>
            )}
          </section>
        </div>
      )}
    </Card>
  )
}
