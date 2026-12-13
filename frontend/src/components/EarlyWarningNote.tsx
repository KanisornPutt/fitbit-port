/* 0.12.2 Part A (REW-04/05): the early-warning signal, in words. Shown on Today's Health
   monitor and above the Vitals charts. A sign, never a diagnosis. */

import { Link } from 'react-router'
import type { EarlyWarning } from '../lib/api'
import { plural } from '../lib/format'
import { Icon } from './icons'

const NAMES: Record<string, string> = {
  resting_heart_rate_bpm: 'resting heart rate',
  heart_rate_variability_ms: 'HRV',
  skin_temp_nightly_celsius: 'skin temperature',
  respiratory_rate_breaths_per_min: 'breathing rate',
  oxygen_saturation_avg_pct: 'SpO₂',
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** "Resting heart rate and skin temperature have run above your usual, and HRV below it, for 2 nights in a row." */
export function earlyWarningSentence(w: EarlyWarning): string {
  const name = (m: string) => NAMES[m] ?? m
  const up = w.measures.filter((m) => m.direction === 'above').map((m) => name(m.metric))
  const down = w.measures.filter((m) => m.direction === 'below').map((m) => name(m.metric))
  const nights = `for ${plural(w.nights, 'night')} in a row`
  let text: string
  if (up.length && down.length) text = `${list(up)} ${up.length > 1 ? 'have' : 'has'} run above your usual, and ${list(down)} below it, ${nights}.`
  else if (up.length) text = `${list(up)} ${up.length > 1 ? 'have' : 'has'} run above your usual ${nights}.`
  else text = `${list(down)} ${down.length > 1 ? 'have' : 'has'} run below your usual ${nights}.`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function earlyWarningTitle(w: EarlyWarning): string {
  return w.level === 'strong' ? 'Early-warning signal · stronger sign' : 'Early-warning signal · worth watching'
}

export function EarlyWarningNote({ warning, linkToVitals = false, className = '' }: { warning: EarlyWarning | null | undefined; linkToVitals?: boolean; className?: string }) {
  if (!warning) return null
  return (
    <div data-testid="early-warning" className={`flex items-start gap-2.5 rounded-card bg-attention-bg p-4 text-fg ${className}`}>
      <Icon name="alert" size={18} className="mt-0.5 shrink-0 text-attention-text" />
      <div className="min-w-0">
        <p className="m-0 font-heading font-bold text-attention-text">{earlyWarningTitle(warning)}</p>
        <p className="m-0 mt-1">
          {earlyWarningSentence(warning)} Together, that can be an early sign of getting run-down or ill. A lighter day and an
          earlier night help if you feel off.
        </p>
        {linkToVitals && (
          <Link to="/vitals" className="inline-flex min-h-11 items-center font-semibold text-main-text underline underline-offset-2">
            See Vitals
          </Link>
        )}
      </div>
    </div>
  )
}
