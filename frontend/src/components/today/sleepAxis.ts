/* Sleep-stage colours and clock-axis maths for the Last night card. */

import { parseDateKey } from '../../lib/dates'

export const STAGES = [
  { key: 'DEEP', label: 'Deep', color: 'var(--st-deep)' },
  { key: 'REM', label: 'REM', color: 'var(--st-rem)' },
  { key: 'LIGHT', label: 'Light', color: 'var(--st-light)' },
  { key: 'AWAKE', label: 'Awake', color: 'var(--st-awake)' },
] as const

/** Minutes from midnight of `dayKey` to the wall-clock time in `iso`. */
export function minutesFrom(dayKey: string, iso: string): number {
  const dayDiff = Math.round((parseDateKey(iso).getTime() - parseDateKey(dayKey).getTime()) / 864e5)
  const m = /T(\d{2}):(\d{2})/.exec(iso)
  return dayDiff * 1440 + (m ? Number(m[1]) * 60 + Number(m[2]) : 0)
}
