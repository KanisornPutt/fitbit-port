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
