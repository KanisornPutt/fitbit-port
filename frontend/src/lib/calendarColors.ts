/* Color-threshold logic for the History Calendars (Journal/Sleep/Activity),
   per docs/v.0.1/design-system.md's "History calendar" pattern. Kept as pure
   functions, separate from the calendar/page components, so the thresholds
   themselves are easy to unit-test in isolation. */

export type DayColor = 'green' | 'amber' | 'red' | 'neutral' | 'empty'

/** Journal: felt_rating 1-2 -> red, 3 -> amber, 4-5 -> green. No entry -> empty. */
export function journalColorForRating(rating: number | null | undefined): DayColor {
  if (rating === null || rating === undefined) return 'empty'
  if (rating <= 2) return 'red'
  if (rating === 3) return 'amber'
  return 'green'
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

/** Activity: steps vs the user's own Steps goal (from /api/goals). With no
    Steps goal set, there is no real threshold to judge against, so cells
    stay neutral rather than inventing a default step count. No data synced
    for that day -> empty. */
export function activityColorForSteps(
  steps: number | null | undefined,
  goalSteps: number | null | undefined,
): DayColor {
  if (steps === null || steps === undefined) return 'empty'
  if (goalSteps === null || goalSteps === undefined) return 'neutral'
  return steps >= goalSteps ? 'green' : 'red'
}
