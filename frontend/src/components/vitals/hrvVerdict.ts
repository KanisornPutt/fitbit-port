/* The HRV verdict (backlog 32): the last 3 nights and the 7-day average read together.
   The backend picks the verdict (metrics/hrv.py); this file only puts it in words. */

import type { HrvTrend, HrvVerdict } from '../../lib/api'
import type { IconName } from '../icons'
import { plural } from '../../lib/format'

type Words = {
  tag: string
  /** Only "Still low" uses the attention colour (D-V6). */
  status: 'good' | 'attention' | 'neutral'
  icon: IconName | null
  lead: string
  rest: string
  todo: string
}

export function hrvWords(verdict: HrvVerdict, daysBelow: number): Words {
  switch (verdict) {
    case 'bouncing_back':
      return {
        tag: 'Bouncing back',
        status: 'good',
        icon: 'up',
        lead: 'Your last 3 nights have recovered.',
        rest: 'The weekly average is still catching up.',
        todo: 'Train as normal if you feel good, and keep your sleep steady.',
      }
    case 'still_low':
      return {
        tag: 'Still low',
        status: 'attention',
        icon: 'down',
        lead: 'Your last 3 nights are still low.',
        rest: `The weekly average has been below your normal range for ${plural(Math.max(1, daysBelow), 'day')}.`,
        todo: 'Go easier and put sleep first. If you also feel unwell, rest.',
      }
    case 'dipping':
      return {
        tag: 'Dipping',
        status: 'neutral',
        icon: 'down',
        lead: 'Your last 3 nights are a little low.',
        rest: "The weekly average isn't, so this may just be chance.",
        todo: 'Nothing to fix yet. An easier day or an early night can help.',
      }
    case 'normal':
      return {
        tag: 'Normal',
        status: 'good',
        icon: 'check',
        lead: 'Your HRV is normal for you.',
        rest: 'Neither your last 3 nights nor the weekly average is low.',
        todo: 'Nothing to change.',
      }
    case 'above_usual':
      return {
        tag: 'Above usual',
        status: 'good',
        icon: 'up',
        lead: 'Your weekly average is above your normal range.',
        rest: "Your last 3 nights aren't low either.",
        todo: "Carry on. Higher than usual isn't always better, so go by how you feel.",
      }
  }
}

/** Without a verdict (too few recent nights): where the weekly average sits, and no advice (RV-02). */
export function averageOnly(t: HrvTrend): string | null {
  if (t.position === null) return null
  const where = { inside: 'inside', above: 'above', below: 'below' }[t.position]
  return `Weekly average ${where} your normal range`
}
