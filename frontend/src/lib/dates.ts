// Local calendar date as YYYY-MM-DD. toISOString() is UTC, which in Asia/Bangkok
// (UTC+7) lands on the previous day before 07:00.
export function localDateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/* One date format across the app (design-system.md, "Formats"), mirroring the
   reference mockup: "Sun, Nov 29" for a day, "Nov 29" for chart ticks, "Sun"
   for weekly charts, "7:46 AM" for clock times. Date-only keys (YYYY-MM-DD)
   are read as local calendar dates, never shifted through UTC. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Parse "YYYY-MM-DD" (or the date part of an ISO datetime) as a local date. */
export function parseDateKey(key: string): Date {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

function toDate(value: string | Date): Date {
  return typeof value === 'string' ? parseDateKey(value) : value
}

/** "Sun, Nov 29" */
export function formatDay(value: string | Date): string {
  const d = toDate(value)
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`
}

/** "Nov 29" — chart x-axis ticks over more than a week. */
export function formatShortDate(value: string | Date): string {
  const d = toDate(value)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

/** "Sun" — chart x-axis ticks for a single week. */
export function formatWeekday(value: string | Date): string {
  return WEEKDAYS[toDate(value).getDay()]
}

/** "November 2026" */
export function formatMonth(value: string | Date): string {
  const d = toDate(value)
  return `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`
}

/** "7:46 AM" from an ISO datetime, as wall-clock time where it was recorded
    (the string's own offset; the app is single-user in Asia/Bangkok). */
export function formatClock(iso: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(iso)
  if (!match) return '—'
  const h = Number(match[1])
  const m = match[2]
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}
