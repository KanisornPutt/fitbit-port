/** Minutes as hours + minutes: 443 -> "7h 23m", 45 -> "45m", 480 -> "8h". */
export function formatDuration(minutes: number): string {
  const total = Math.round(Math.abs(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

/** Signed delta, e.g. vs. a goal: 30 -> "+30m", -72 -> "-1h 12m", 0 -> "+0m". */
export function formatSignedDuration(minutes: number): string {
  const sign = Math.round(minutes) < 0 ? '-' : '+'
  return `${sign}${formatDuration(minutes)}`
}

/** Minutes as whole hours + leftover minutes: 450 -> { hours: 7, minutes: 30 }. */
export function splitMinutes(total: number): { hours: number; minutes: number } {
  const t = Math.max(0, Math.round(Number.isFinite(total) ? total : 0))
  return { hours: Math.floor(t / 60), minutes: t % 60 }
}

/** Inverse of splitMinutes: 7 h 30 min -> 450. Blank or bad parts count as 0. */
export function joinMinutes(hours: number, minutes: number): number {
  const part = (n: number) => Math.max(0, Math.round(Number.isFinite(n) ? n : 0))
  return part(hours) * 60 + part(minutes)
}

/** Plain words for short spans, as in "21 min" or "2h 30m". */
export function formatDurationWords(minutes: number): string {
  const total = Math.round(minutes)
  return total < 60 ? `${total} min` : formatDuration(total)
}

/** A weekly minute total as its per-day equivalent, rounded to whole minutes. */
export function weeklyToDaily(weekly: number): number {
  return Math.round(weekly / 7)
}

/** A per-day minute target as the weekly total that gets stored. */
export function dailyToWeekly(daily: number): number {
  return Math.round(daily * 7)
}
