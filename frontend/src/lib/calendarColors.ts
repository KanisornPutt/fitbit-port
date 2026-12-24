/* Cell logic for the planner-page month calendar (Journal / Sleep / Activity),
   per docs/design/design-system.md "History calendar" and the Field Notes
   mockup. Pure functions, kept apart from the component so the thresholds and
   labels are unit-tested on their own.

   Colour rules (backlog "Red is overused"): cells are mostly neutral. Good
   (green + a check) marks a goal met, warn (amber) marks a night well short.
   Red is never used for sleep or steps; it stays for genuine anomalies. */

import { formatCompact, formatNumber } from './format'
import { formatDuration, formatSignedDuration } from './duration'
import { formatDay } from './dates'

export type DayColor = 'green' | 'amber' | 'red' | 'neutral' | 'empty'

/** How saturated a legacy dot renders. 1 = full colour. */
export type DayIntensity = 0.4 | 0.7 | 1

/** Everything one calendar cell needs to draw itself. */
export type CalendarCell = {
  /** green = goal met (drawn with a check), amber = well short, red = genuine attention only. */
  color: DayColor
  /** Short label under the date (hidden on phones). */
  label?: string | null
  /** 0–1: a progress bar along the cell's foot (share of the goal). */
  fill?: number | null
  /** 1–5: background shade step (Activity's graded steps-vs-goal). 0/undefined = none. */
  shade?: number
  /** A small ring in the corner, e.g. "a nap that day". */
  mark?: boolean
  /** Hatched "in progress" (today). */
  inProgress?: boolean
  /** Days after today: drawn, but not tappable. */
  future?: boolean
  /** A score view: the number lower right above a full-width line, on a light tint.
      Replaces the label, bar, check and corner ring. */
  score?: { value: number; fill: string; text: string }
  /** Full screen-reader description of the cell. */
  ariaLabel?: string
}

/* ---------- Journal (on hold: unchanged behaviour) ---------- */

/** Journal: felt_rating 1-2 -> red, 3 -> amber, 4-5 -> green. No entry -> empty. */
export function journalColorForRating(rating: number | null | undefined): DayColor {
  if (rating === null || rating === undefined) return 'empty'
  if (rating <= 2) return 'red'
  if (rating === 3) return 'amber'
  return 'green'
}

/** The felt_rating itself, as the cell label. */
export function journalLabelForRating(rating: number | null | undefined): string | null {
  if (rating === null || rating === undefined) return null
  return String(rating)
}

/* ---------- Sleep ---------- */

/** A night this far under goal (or more) is "well short" (amber). */
export const SLEEP_WELL_SHORT_MINUTES = 120

/** Main-sleep duration vs. goal: at/above goal -> green, 2h+ under -> amber,
    anything in between stays neutral. No session -> empty. Never red. */
export function sleepColorForDuration(minutes: number | null | undefined, goalMinutes: number): DayColor {
  if (minutes === null || minutes === undefined) return 'empty'
  const delta = minutes - goalMinutes
  if (delta >= 0) return 'green'
  if (delta <= -SLEEP_WELL_SHORT_MINUTES) return 'amber'
  return 'neutral'
}

/** Duration vs. goal: "+21m", "-1h 12m". (A met goal's check is drawn by the
    calendar beside the date, from the green colour.) */
export function sleepLabelForDuration(minutes: number | null | undefined, goalMinutes: number): string | null {
  if (minutes === null || minutes === undefined) return null
  return formatSignedDuration(minutes - goalMinutes)
}

export function sleepCell({
  dateKey,
  todayKey,
  minutes,
  napCount = 0,
  goalMinutes,
  latestSyncedNight,
}: {
  dateKey: string
  todayKey: string
  /** Main-sleep minutes that night (naps excluded), or undefined. */
  minutes: number | undefined
  napCount?: number
  goalMinutes: number
  /** Most recent night with data. Missing nights after it are "not synced". */
  latestSyncedNight: string | null
}): CalendarCell {
  const day = formatDay(dateKey)
  if (dateKey > todayKey) return { color: 'empty', future: true, ariaLabel: `${day}, upcoming` }
  if (dateKey === todayKey && minutes === undefined) {
    return { color: 'neutral', label: 'tonight', inProgress: true, ariaLabel: `${day}, today, in progress` }
  }
  if (minutes === undefined) {
    const unsynced = latestSyncedNight === null || dateKey > latestSyncedNight
    return {
      color: 'empty',
      label: unsynced ? 'not synced' : 'no record',
      fill: 0,
      ariaLabel: `${day}, ${unsynced ? 'not synced yet' : 'no sleep recorded'}`,
    }
  }
  const nap = napCount > 0
  return {
    color: sleepColorForDuration(minutes, goalMinutes),
    label: sleepLabelForDuration(minutes, goalMinutes),
    fill: Math.min(1, minutes / goalMinutes),
    mark: nap,
    ariaLabel: `${day}, ${formatDuration(minutes)}, ${formatSignedDuration(minutes - goalMinutes)} vs goal${
      nap ? `, plus ${napCount === 1 ? 'a nap' : `${napCount} naps`}` : ''
    }`,
  }
}

/* ---------- Activity ---------- */

/** FR-025 graded shading: 1 (far under goal) … 5 (well over goal).
    Steps: <50% of goal -> 1, <75% -> 2, <100% -> 3, <125% -> 4, else 5. */
export function activityShadeForSteps(steps: number, goalSteps: number): 1 | 2 | 3 | 4 | 5 {
  const r = goalSteps > 0 ? steps / goalSteps : 0
  if (r < 0.5) return 1
  if (r < 0.75) return 2
  if (r < 1) return 3
  if (r < 1.25) return 4
  return 5
}

/** Steps cell. The shade carries the meaning (visual first); the label is the
    raw count, compact ("12k"); a met goal is green (the calendar adds a check). With no
    steps goal set there is nothing to judge against: neutral, no shade. Today
    is still accumulating: hatched, no verdict. */
export function activityCell({
  dateKey,
  todayKey,
  steps,
  goalSteps,
}: {
  dateKey: string
  todayKey: string
  steps: number | undefined
  goalSteps: number | null
}): CalendarCell {
  const day = formatDay(dateKey)
  if (dateKey > todayKey) return { color: 'empty', future: true, ariaLabel: `${day}, upcoming` }
  const isToday = dateKey === todayKey
  if (steps === undefined) {
    return isToday
      ? { color: 'neutral', label: 'today', inProgress: true, ariaLabel: `${day}, today, no steps synced yet` }
      : { color: 'empty', label: 'no data', ariaLabel: `${day}, no activity synced` }
  }
  const count = `${formatNumber(steps)} steps`
  if (isToday) {
    return {
      color: 'neutral',
      label: formatCompact(steps),
      inProgress: true,
      fill: goalSteps ? Math.min(1, steps / goalSteps) : null,
      ariaLabel: `${day}, today, ${count} so far`,
    }
  }
  if (goalSteps === null || goalSteps <= 0) {
    return { color: 'neutral', label: formatCompact(steps), ariaLabel: `${day}, ${count}` }
  }
  const met = steps >= goalSteps
  return {
    color: met ? 'green' : 'neutral',
    label: formatCompact(steps),
    shade: activityShadeForSteps(steps, goalSteps),
    ariaLabel: `${day}, ${count}, ${Math.round((steps / goalSteps) * 100)}% of goal${met ? ', goal met' : ''}`,
  }
}
