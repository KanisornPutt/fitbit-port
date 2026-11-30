/* Plain-language helpers for the Recovery card. Component scores map a
   z-score onto 0–100 where 50 = exactly your baseline (backend
   metrics/recovery.py), so <40 reads "worse than usual". */

import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import type { SubscoreKey } from './story'

export function recoveryWord(score: number): string {
  if (score < 34) return 'Rest day'
  if (score < 67) return 'Go easy today'
  return 'Ready to push'
}

/** Where a component score sits vs. your baseline, in words. */
function relative(v: number, better: string, worse: string): string {
  if (v >= 60) return better
  if (v < 40) return worse
  return 'usual'
}

export type RecoveryContext = {
  sleepInBedMinutes: number | null
  hrvLatest: number | null
  rhrLatest: number | null
  /** Anomaly-flagged metrics get the attention colour on their "why". */
  rhrFlagged: boolean
  hrvFlagged: boolean
}

export function subscoreWhy(key: SubscoreKey, v: number, ctx: RecoveryContext): string {
  switch (key) {
    case 'sleep': {
      const rel = relative(v, 'longer than usual', 'shorter than usual')
      return ctx.sleepInBedMinutes !== null ? `${formatDuration(ctx.sleepInBedMinutes)} in bed, ${rel}` : rel
    }
    case 'hrv': {
      const rel = relative(v, 'above usual', 'below usual')
      return ctx.hrvLatest !== null ? `${formatNumber(ctx.hrvLatest)} ms, ${rel}` : rel
    }
    case 'resting_heart_rate': {
      // Inverted: a low score means the heart rate ran high.
      const rel = relative(v, 'lower than usual', 'high')
      return ctx.rhrLatest !== null ? `${formatNumber(ctx.rhrLatest)} bpm, ${rel}` : rel
    }
  }
}
