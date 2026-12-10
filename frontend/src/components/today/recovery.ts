/* Plain-language helpers for the Recovery card. Scores map a z-score onto
   0–100 where about 70 (the backend's `scale.centre`) = exactly your
   baseline (backend metrics/recovery.py). The word bands come from the
   backend with the score, so they are never hard-coded here. */

import { formatDuration } from '../../lib/duration'
import type { RecoveryScale } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import type { SubscoreKey } from './story'

export function recoveryWord(score: number, scale: RecoveryScale): string {
  if (score < scale.rest_below) return 'Rest day'
  if (score < scale.easy_below) return 'Go easy today'
  if (score < scale.ready_from) return 'Normal day'
  return 'Ready to push'
}

/** Where a component score sits vs. your baseline, in words. */
function relative(v: number, scale: RecoveryScale, better: string, worse: string): string {
  if (v >= scale.component_better_from) return better
  if (v < scale.component_worse_below) return worse
  return 'usual'
}

export type RecoveryContext = {
  sleepAsleepMinutes: number | null
  hrvLatest: number | null
  rhrLatest: number | null
  /** Anomaly-flagged metrics get the attention colour on their "why". */
  rhrFlagged: boolean
  hrvFlagged: boolean
}

export function subscoreWhy(key: SubscoreKey, v: number, ctx: RecoveryContext, scale: RecoveryScale): string {
  switch (key) {
    case 'sleep': {
      const rel = relative(v, scale, 'longer than usual', 'shorter than usual')
      return ctx.sleepAsleepMinutes !== null ? `${formatDuration(ctx.sleepAsleepMinutes)} asleep, ${rel}` : rel
    }
    case 'hrv': {
      const rel = relative(v, scale, 'above usual', 'below usual')
      return ctx.hrvLatest !== null ? `${formatNumber(ctx.hrvLatest)} ms, ${rel}` : rel
    }
    case 'resting_heart_rate': {
      // Inverted: a low score means the heart rate ran high.
      const rel = relative(v, scale, 'lower than usual', 'high')
      return ctx.rhrLatest !== null ? `${formatNumber(ctx.rhrLatest)} bpm, ${rel}` : rel
    }
  }
}
