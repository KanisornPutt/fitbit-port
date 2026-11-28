/* Color-threshold logic for the History Calendars (Journal/Sleep/Activity),
   per docs/v.0.1/design-system.md's "History calendar" pattern. Kept as pure
   functions, separate from the calendar/page components, so the thresholds
   themselves are easy to unit-test in isolation. */

export type DayColor = 'green' | 'amber' | 'red' | 'neutral' | 'empty'

/** FR-028a: how saturated a day's dot/shading should render, on top of its
    DayColor hue — lets Activity grade intensity by how far above/below goal
    a day was, rather than a flat two-color split. 1 = full color. */
export type DayIntensity = 0.4 | 0.7 | 1

/** Journal: felt_rating 1-2 -> red, 3 -> amber, 4-5 -> green. No entry -> empty. */
export function journalColorForRating(rating: number | null | undefined): DayColor {
  if (rating === null || rating === undefined) return 'empty'
  if (rating <= 2) return 'red'
  if (rating === 3) return 'amber'
  return 'green'
}

/** FR-028a: the dot's summary label — the felt_rating itself. */
export function journalLabelForRating(rating: number | null | undefined): string | null {
  if (rating === null || rating === undefined) return null
  return String(rating)
}

/** Sleep: duration vs goal_minutes_per_night (metrics/config.yaml) — at/above
    goal is green, within 60 minutes under is amber, further under is red.
    No session that night -> empty. */
export function sleepColorForDuration(
  minutes: number | null | undefined,
  goalMinutes: number,
): DayColor {
  if (minutes === null || minutes === undefined) return 'empty'
  if (minutes >= goalMinutes) return 'green'
  if (minutes >= goalMinutes - 60) return 'amber'
  return 'red'
}

/** FR-028a: the dot's summary label — duration vs. goal delta, in hours,
    e.g. "+0.5h" or "-1.2h". */
export function sleepLabelForDuration(
  minutes: number | null | undefined,
  goalMinutes: number,
): string | null {
  if (minutes === null || minutes === undefined) return null
  const deltaHours = (minutes - goalMinutes) / 60
  const sign = deltaHours >= 0 ? '+' : ''
  return `${sign}${deltaHours.toFixed(1)}h`
}

/** Activity: steps vs the user's own Steps goal (from /api/goals). With no
    Steps goal set, there is no real threshold to judge against, so cells
    stay neutral rather than inventing a default step count. No data synced
    for that day -> empty. */
export function activityColorForSteps(
  steps: number | null | undefined,
  goalSteps: number | null | undefined,
  inProgress = false,
): DayColor {
  if (steps === null || steps === undefined) return 'empty'
  // Today is still accumulating: no pass/fail verdict until it's over.
  if (inProgress) return 'neutral'
  if (goalSteps === null || goalSteps === undefined) return 'neutral'
  return steps >= goalSteps ? 'green' : 'red'
}

/** FR-025: graded shading intensity for how far above/below goal steps were,
    rather than a flat binary green/red. Within 10% of goal is the mildest
    shade; beyond 30% away is full intensity. No goal set -> flat (1), since
    'neutral' already carries no judgment. */
export function activityIntensityForSteps(
  steps: number | null | undefined,
  goalSteps: number | null | undefined,
  inProgress = false,
): DayIntensity {
  if (inProgress) return 1
  if (steps === null || steps === undefined || goalSteps === null || goalSteps === undefined || goalSteps <= 0) {
    return 1
  }
  const fractionAway = Math.abs(steps - goalSteps) / goalSteps
  if (fractionAway >= 0.3) return 1
  if (fractionAway >= 0.1) return 0.7
  return 0.4
}

/** FR-028a: the dot's summary label — steps over/under goal, e.g. "+2.3k" or
    "-800". No goal set, or today (still in progress) -> the raw step count. */
export function activityLabelForSteps(
  steps: number | null | undefined,
  goalSteps: number | null | undefined,
  inProgress = false,
): string | null {
  if (steps === null || steps === undefined) return null
  if (inProgress || goalSteps === null || goalSteps === undefined) return String(steps)
  const delta = steps - goalSteps
  const sign = delta >= 0 ? '+' : '-'
  const magnitude = Math.abs(delta)
  const formatted = magnitude >= 1000 ? `${(magnitude / 1000).toFixed(1)}k` : String(magnitude)
  return `${sign}${formatted}`
}
