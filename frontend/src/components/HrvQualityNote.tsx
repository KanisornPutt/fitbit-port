/* RH-05 (0.11.1): when last night's overnight HRV readings covered too little of the
   night, its HRV is left out of the score, trend and normal range. Shown on Today's
   recovery card and the Vitals HRV card. */

import type { HrvQuality } from '../lib/api'
import { formatShortDate } from '../lib/dates'
import { InfoTip } from './InfoTip'

export function HrvQualityNote({ quality, className = '' }: { quality: HrvQuality | null | undefined; className?: string }) {
  if (!quality?.low_quality) return null
  const share = quality.coverage === null ? null : Math.round(quality.coverage * 100)
  return (
    <p className={`m-0 text-sm text-fg-muted ${className}`} data-testid="hrv-quality-note">
      HRV on {formatShortDate(quality.night)} covered only part of the night, so it's left out.
      <span className="ml-1.5">
        <InfoTip label="Why this night's HRV is left out">
          {share === null ? 'Your tracker took few HRV readings that night.' : `Your tracker took HRV readings for about ${share}% of your time asleep.`}{' '}
          Below half the night, one night's HRV isn't reliable, so the recovery score, the 7-day trend and the normal range skip it.
        </InfoTip>
      </span>
    </p>
  )
}
