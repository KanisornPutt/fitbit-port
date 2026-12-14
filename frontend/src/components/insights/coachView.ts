/* Helpers for the Coach's view card on Insights (R4-22, merged with the weekly review in
   0.12.2): how the last 30 days of "things to try" went, and where an insight came from. */

import type { CoachNote } from '../../lib/api'
import { localDateKey } from '../../lib/dates'

/** What "Ask the coach" puts in the message box when this server has no automatic review. */
export const WEEKLY_REVIEW_PROMPT = 'Do my weekly review'
export const TRIES_WINDOW_DAYS = 30

export const SOURCE_LABEL: Record<string, string> = {
  desktop: 'Claude Desktop',
  chat: 'the dashboard chat',
  digest: 'the morning digest',
}

export type TriesSummary = { done: number; skipped: number; noAnswer: number }

/** Tries from the last 30 days, by outcome. Still-open tries (under a week old) are not counted. */
export function summarizeTries(notes: CoachNote[], today: Date = new Date()): TriesSummary {
  const from = new Date(today)
  from.setDate(from.getDate() - TRIES_WINDOW_DAYS)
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
