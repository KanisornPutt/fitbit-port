import type { AnomalyFlag } from './api'

/* One source of truth for "is this vital OK?", shared by Today's health
   monitor and the Vitals page so they can never disagree (backlog C4).
   Everything here is derived from FR-013's anomaly flag. */

export type VitalStatus = 'green' | 'red' | 'muted'

/** FR-013's anomaly flag (the same one Vitals shows) -> status dot, so a
    flagged metric is never green here. */
export function vitalStatus(flag: AnomalyFlag | undefined): VitalStatus {
  if (!flag || flag.status === 'insufficient_baseline') return 'muted'
  return flag.flagged ? 'red' : 'green'
}

/** The words that go with each status (colour is never the only signal). */
export const VITAL_STATUS_WORDS: Record<VitalStatus, string> = {
  green: 'Within usual',
  red: 'Outside usual',
  muted: 'Baseline building',
}

/** The personal usual range (baseline mean ± z threshold × SD), computed by
    the API from metrics/config.yaml; exactly the band a night must leave to
    count towards a flag. Null while the baseline is still building. */
export function usualRange(flag: AnomalyFlag | undefined): { low: number; high: number } | null {
  if (!flag || flag.status !== 'ok') return null
  const r = flag.usual_range
  if (!r || !Number.isFinite(r.low) || !Number.isFinite(r.high)) return null
  return r
}

/** The direction that counts as "worse" for this vital (from the API). */
export function worseDirection(flag: AnomalyFlag | undefined): 'above' | 'below' {
  return flag?.direction === 'below' ? 'below' : 'above'
}

/** How many of the most recent nights sit outside the usual range in the
    "worse" direction (the flag's running streak). Counts even before the
    streak is long enough to flag. */
export function nightsOutside(flag: AnomalyFlag | undefined): number {
  if (!flag || flag.status !== 'ok') return 0
  return flag.consecutive_count
}

/** "Above usual" / "Below usual" for a flagged metric. */
export function outsideWord(flag: AnomalyFlag | undefined): string {
  return worseDirection(flag) === 'below' ? 'Below usual' : 'Above usual'
}
