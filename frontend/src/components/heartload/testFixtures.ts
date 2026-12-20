/* Test-only: made-up heart-load weeks. Not imported by app code. */

import type { HeartLoadFinding, HeartLoadStatus, HeartLoadWeek } from '../../lib/api'

const addDays = (key: string, n: number) => {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/** A week starting on `start` (a Monday): the days split the total evenly unless `days` is given. */
export function makeWeek(start: string, o: Partial<HeartLoadWeek> & { pct?: number | null; status?: HeartLoadStatus | null } = {}): HeartLoadWeek {
  const total = o.total ?? 400
  const target = o.target === undefined ? 400 : o.target
  const pct = o.pct === undefined ? (target ? (total / target) * 100 : null) : o.pct
  return {
    start,
    end: addDays(start, 6),
    partial: false,
    days: Array.from({ length: 7 }, (_, i) => ({ date: addDays(start, i), load: Math.round(total / 7) })),
    total,
    days_with_data: 7,
    target,
    pct,
    status: pct === null ? null : pct < 80 ? 'under' : pct <= 110 ? 'maintaining' : pct <= 150 ? 'building' : 'too_much',
    to_go: null,
    days_left: 0,
    recovery_avg: 72,
    recovery_low_days: 0,
    recovery_days: 7,
    finding: null,
    ...o,
  }
}

export const spike = (pct = 168): HeartLoadFinding => ({ kind: 'spike_recovery_dropping', pct, recovery: [64, 61, 66], weeks_pct: [90, 100, pct] })
export const highWell = (pct = 125): HeartLoadFinding => ({ kind: 'high_recovering_well', pct, recovery: [72, 75, 78], weeks_pct: [90, 100, pct] })
export const belowThree = (): HeartLoadFinding => ({ kind: 'below_usual_3_weeks', pct: 70, recovery: [70, 71, 72], weeks_pct: [75, 72, 70] })

/** 8 weeks starting Monday 2026-11-02, the last one (Dec 21) running. Made-up numbers. */
export const MONDAYS = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']
