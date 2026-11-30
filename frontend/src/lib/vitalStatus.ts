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

/** Mirrors metrics/config.yaml `anomaly_flags.z_score_threshold`. The API
    doesn't return it yet (follow-up), so keep these two in step. */
export const ANOMALY_Z_THRESHOLD = 2

/** Mirrors metrics/config.yaml `anomaly_flags_metrics`: the direction that
    counts as "worse" for each vital. */
export const ANOMALY_DIRECTION: Record<string, 'above' | 'below'> = {
  resting_heart_rate_bpm: 'above',
  heart_rate_variability_ms: 'below',
  skin_temp_nightly_celsius: 'above',
  respiratory_rate_breaths_per_min: 'above',
  oxygen_saturation_avg_pct: 'below',
}

/** The personal usual range: baseline mean ± threshold × SD, i.e. exactly
    the band a night must leave to count towards a flag. Null while the
    baseline is still building. */
export function usualRange(flag: AnomalyFlag | undefined): { low: number; high: number } | null {
  if (!flag || flag.status !== 'ok' || !flag.baseline.valid) return null
  const { mean, stddev } = flag.baseline
  if (mean === null || stddev === null || !Number.isFinite(mean) || !Number.isFinite(stddev)) return null
  return { low: mean - ANOMALY_Z_THRESHOLD * stddev, high: mean + ANOMALY_Z_THRESHOLD * stddev }
}

/** How many of the most recent nights sit outside the usual range in the
    "worse" direction (the flag's running streak). Counts even before the
    streak is long enough to flag. */
export function nightsOutside(flag: AnomalyFlag | undefined): number {
  if (!flag || flag.status !== 'ok') return 0
  return flag.consecutive_count
}

/** "Above usual" / "Below usual" for a flagged metric. */
export function outsideWord(metric: string): string {
  return ANOMALY_DIRECTION[metric] === 'below' ? 'Below usual' : 'Above usual'
}
