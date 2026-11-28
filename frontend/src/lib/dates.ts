// Local calendar date as YYYY-MM-DD. toISOString() is UTC, which in Asia/Bangkok
// (UTC+7) lands on the previous day before 07:00.
export function localDateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
