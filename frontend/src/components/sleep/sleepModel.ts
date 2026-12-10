/* Sleep page data shaping and plain-language copy. Pure functions so the
   words are unit-tested (sleepModel.test.ts).

   Night rule (backend C8): a night is filed under its wake date; the longest
   session that date is the main sleep, anything else that date is a nap.
   Aggregates use main sleep only and skip unsynced nights. */

import type { SleepResponse, SleepSummary, SleepWindow } from '../../lib/api'
import { formatDay, localDateKey, parseDateKey } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'

export type Night = { date: string; main: SleepSummary; naps: SleepSummary[] }

export function groupNights(sessions: SleepSummary[]): Record<string, Night> {
  const byDate: Record<string, SleepSummary[]> = {}
  for (const s of sessions) (byDate[s.night_date] ??= []).push(s)
  const out: Record<string, Night> = {}
  for (const [date, list] of Object.entries(byDate)) {
    const sorted = [...list].sort((a, b) => b.duration_minutes - a.duration_minutes)
    out[date] = { date, main: sorted[0], naps: sorted.slice(1) }
  }
  return out
}

export function isNap(session: SleepSummary, nights: Record<string, Night>): boolean {
  return nights[session.night_date]?.main.id !== session.id
}

/** The one figure for a night (release 0.9.1, mirrors backend night_sleep_minutes):
    time asleep, falling back to time in bed when the night has no stages. */
export const nightMinutes = (s: Pick<SleepSummary, 'asleep_minutes' | 'duration_minutes'>) => s.asleep_minutes ?? s.duration_minutes

/** Minutes a night counts as against the goal. */
export const mainMinutes = nightMinutes

export function latestSyncedNight(nights: Record<string, Night>): string | null {
  const dates = Object.keys(nights).sort()
  return dates.length ? dates[dates.length - 1] : null
}

/** Date keys of a window, oldest first. Falls back to the 7 nights ending yesterday. */
export function windowDates(window: SleepWindow | undefined, nights = 7, today = new Date()): string[] {
  const end = window ? parseDateKey(window.end) : new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const count = window?.nights ?? nights
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (count - 1 - i))
    return localDateKey(d)
  })
}

/* ---------- Copy ---------- */

export type Hint = { status: 'good' | 'warn' | 'neutral'; text: string }

/** "6 of 7 nights synced", or null when every night in the window synced. */
export function syncedNote(counted: number | undefined, window: SleepWindow | undefined): string | null {
  if (counted === undefined || !window || counted >= window.nights) return null
  return `${counted} of ${window.nights} nights synced`
}

export function averageHint(avg: number | null, goal: number, longRun = false): Hint {
  if (avg === null) return { status: 'neutral', text: 'No nights synced in this window yet.' }
  const delta = Math.round(avg - goal)
  if (delta >= 0) return { status: 'good', text: `${formatDuration(delta)} over your ${formatDuration(goal)} goal.` }
  if (longRun) return { status: 'neutral', text: `Your longer-run norm: about ${formatDuration(-delta)} under goal.` }
  return { status: 'warn', text: `${formatDuration(-delta)} a night under your ${formatDuration(goal)} goal.` }
}

export function debtHint(debt: number | null, goal: number): Hint {
  if (debt === null) return { status: 'neutral', text: 'Not enough nights to tell yet.' }
  if (debt <= 0) return { status: 'good', text: 'No sleep owed this week.' }
  const nights = debt / goal
  if (nights < 0.5) return { status: 'neutral', text: `Less than half a night owed. Lower is better.` }
  const words = Math.round(nights) <= 1 ? "About one full night's" : `About ${Math.round(nights)} full nights'`
  return { status: 'warn', text: `${words} sleep owed. Lower is better.` }
}

export const STEADY_BEDTIME_MINUTES = 30

export function consistencyHint(stddev: number | null): Hint {
  if (stddev === null) return { status: 'neutral', text: 'Needs a few more nights to measure.' }
  if (stddev <= STEADY_BEDTIME_MINUTES) return { status: 'good', text: 'Steady bedtimes. Steady is under ±30m.' }
  if (stddev <= 60) return { status: 'neutral', text: 'Fairly steady. Steady is under ±30m.' }
  return { status: 'warn', text: 'Bedtimes vary widely. Steady is under ±30m.' }
}

export type Headline = { lead: string; em: string; tail: string }

export function sleepHeadline(data: Pick<SleepResponse, 'avg_asleep_minutes_7d' | 'goal_minutes_per_night' | 'bedtime_consistency_stddev_minutes_7d'>): Headline {
  const avg = data.avg_asleep_minutes_7d
  const goal = data.goal_minutes_per_night
  if (avg === null) return { lead: 'No sleep has ', em: 'synced this week', tail: ' yet.' }
  const sd = data.bedtime_consistency_stddev_minutes_7d
  const delta = Math.round(avg - goal)
  const goalPart = delta >= 0 ? 'right at or above your goal' : `${formatDuration(-delta)} under your goal`
  const bedPart =
    sd === null ? '' : sd <= STEADY_BEDTIME_MINUTES ? ', with steady bedtimes' : `, with bedtimes wandering by ±${formatDuration(sd)}`
  return { lead: "You've averaged ", em: `${formatDuration(avg)} asleep a night`, tail: ` this week — ${goalPart}${bedPart}.` }
}

/** One or two sentences: how many nights met the goal, and what hasn't synced. */
export function sleepLede(dates: string[], nights: Record<string, Night>, goal: number): string {
  const synced = dates.filter((d) => nights[d])
  const missing = dates.filter((d) => !nights[d])
  const parts: string[] = []
  if (synced.length) {
    const met = synced.filter((d) => mainMinutes(nights[d].main) >= goal)
    const longest = synced.reduce((a, b) => (mainMinutes(nights[b].main) > mainMinutes(nights[a].main) ? b : a))
    const longestText = `${formatDay(longest)} at ${formatDuration(mainMinutes(nights[longest].main))}`
    if (met.length === 0) {
      parts.push(`None of these nights reached ${formatDuration(goal)}; the longest was ${longestText}.`)
    } else if (met.length === 1) {
      parts.push(`Only ${formatDay(met[0])} reached ${formatDuration(goal)} (${formatDuration(mainMinutes(nights[met[0]].main))}).`)
    } else {
      parts.push(`${met.length} of ${synced.length} nights reached ${formatDuration(goal)}; the longest was ${longestText}.`)
    }
    const napCount = synced.reduce((n, d) => n + nights[d].naps.length, 0)
    if (napCount) parts.push(`${napCount === 1 ? 'One nap' : `${napCount} naps`} logged, not counted in the averages.`)
  }
  if (missing.length === 1) {
    parts.push(`${formatDay(missing[0])} hasn't synced, so the 7-day figures average the other ${synced.length}.`)
  } else if (missing.length > 1) {
    parts.push(`${missing.length} nights haven't synced, so the 7-day figures average the other ${synced.length}.`)
  }
  return parts.join(' ')
}
