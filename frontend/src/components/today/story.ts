/* Data-generated story headline + lede for Today (Direction C "Field Notes").
   Pure functions so the wording is unit-tested; the page turns the segments
   into JSX (<em> = highlighted key phrase, <b> = emphasised figure).
   Every figure comes from real data; a missing input drops its sentence or
   falls back to an honest "not synced yet" line, never an invented number. */

import { formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import type { RecoveryScale } from '../../lib/api'
import { formatNumber } from '../../lib/format'

export type Segment = string | { em: string } | { b: string }

export type VitalFlagInput = {
  /** FR-013 anomaly flag (the same one Vitals shows). */
  flagged: boolean
  consecutive: number
  /** z of the latest reading vs. the personal baseline, if known. */
  z: number | null
}

export type Subscores = { hrv: number | null; resting_heart_rate: number | null; sleep: number | null }

export type StoryInput = {
  recovery: { score: number | null; subscores: Subscores; scale: RecoveryScale } | null
  /** Last night if synced, else the latest synced night (isLastNight false). */
  night: { nightDate: string; asleepMinutes: number; isLastNight: boolean } | null
  sleepGoalMinutes: number | null
  rhr: VitalFlagInput | null
  hrv: VitalFlagInput | null
  stepsToday: number | null
  /** An unread irregular-rhythm alert is on the page: never add that the heart looks fine. */
  rhythmAlert?: boolean
}

/** Signed duration with a real minus: −1h 7m, +21m. */
export const signedDuration = (minutes: number) => `${Math.round(minutes) < 0 ? '−' : '+'}${formatDuration(minutes)}`

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const numberWord = (n: number) => NUMBER_WORDS[n] ?? formatNumber(n)

/** Short = more than 30 minutes under the sleep goal. */
const SHORT_MARGIN_MIN = 30

export const SUBSCORE_NAMES = {
  sleep: 'sleep',
  hrv: 'heart rate variability',
  resting_heart_rate: 'resting heart rate',
} as const

export type SubscoreKey = keyof typeof SUBSCORE_NAMES

/** The component pulling recovery down: the lowest one, if it is below the
    scale's `component_worse_below` (noticeably worse than your usual). */
export function weakestSubscore(subscores: Subscores, scale: RecoveryScale): SubscoreKey | null {
  let worst: SubscoreKey | null = null
  for (const key of Object.keys(SUBSCORE_NAMES) as SubscoreKey[]) {
    const v = subscores[key]
    if (v === null || v === undefined) continue
    if (worst === null || v < (subscores[worst] as number)) worst = key
  }
  return worst !== null && (subscores[worst] as number) < scale.component_worse_below ? worst : null
}

function nightIsShort(input: StoryInput): boolean | null {
  if (!input.night || !input.sleepGoalMinutes) return null
  return input.night.asleepMinutes < input.sleepGoalMinutes - SHORT_MARGIN_MIN
}

export function buildHeadline(input: StoryInput): Segment[] {
  const short = nightIsShort(input)
  const nightPhrase = short === null ? null : short ? 'A short night' : 'A full night'
  const hrvSteady = !input.rhythmAlert && !!input.hrv && !input.hrv.flagged && input.hrv.z !== null && Math.abs(input.hrv.z) < 1

  // 1. A genuine anomaly leads the story.
  if (input.rhr?.flagged) {
    const phrase = `resting heart rate has run high ${numberWord(input.rhr.consecutive)} nights running`
    if (nightPhrase) return [`${nightPhrase}${hrvSteady ? ' and steady HRV' : ''} — but your `, { em: phrase }, '.']
    return ['Your ', { em: phrase }, '.']
  }
  if (input.hrv?.flagged) {
    const phrase = `heart rate variability has run low ${numberWord(input.hrv.consecutive)} nights running`
    if (nightPhrase) return [`${nightPhrase} — but your `, { em: phrase }, '.']
    return ['Your ', { em: phrase }, '.']
  }

  // 2. Otherwise the night is the story.
  const calm = !input.rhythmAlert && !!input.rhr && !!input.hrv && !input.rhr.flagged && !input.hrv.flagged
  if (input.night && nightPhrase && input.sleepGoalMinutes) {
    const asleep = formatDuration(input.night.asleepMinutes)
    const tail = calm ? ', and your heart is within its usual range.' : '.'
    if (short) {
      const under = formatDuration(input.sleepGoalMinutes - input.night.asleepMinutes)
      return [`${nightPhrase}: `, { em: `${asleep} asleep` }, `, ${under} under your goal${tail}`]
    }
    return [`${nightPhrase}: `, { em: `${asleep} asleep` }, tail]
  }
  if (input.night) {
    return ['You spent ', { em: `${formatDuration(input.night.asleepMinutes)} asleep` }, ' on your latest synced night.']
  }

  // 3. No night: lead with recovery if it exists.
  if (input.recovery?.score !== null && input.recovery?.score !== undefined) {
    return ['Recovery is ', { em: `${Math.round(input.recovery.score)} of 100` }, ' today.']
  }

  // 4. Nothing at all.
  return [{ em: 'Nothing has synced yet' }, ' — today’s story starts with your next sync.']
}

export function buildLede(input: StoryInput): Segment[] {
  const out: Segment[] = []

  const score = input.recovery?.score
  if (score !== null && score !== undefined) {
    const weakest = input.recovery ? weakestSubscore(input.recovery.subscores, input.recovery.scale) : null
    out.push('Recovery is ', { b: `${Math.round(score)} of 100` })
    if (weakest) {
      const name = weakest === 'resting_heart_rate' && input.rhr?.flagged ? 'that heart rate' : `your ${SUBSCORE_NAMES[weakest]}`
      out.push(`, held back mostly by ${name}. `)
    } else {
      out.push('. ')
    }
  }

  if (input.night) {
    const asleep = formatDuration(input.night.asleepMinutes)
    if (input.night.isLastNight) out.push('Last night you slept ', { b: asleep })
    else out.push(`Your latest synced night, ${formatDay(input.night.nightDate)}, you slept `, { b: asleep })
    if (input.sleepGoalMinutes) {
      out.push(': ', { b: signedDuration(input.night.asleepMinutes - input.sleepGoalMinutes) }, ' against your goal. ')
    } else {
      out.push('. ')
    }
  } else {
    out.push('No sleep has synced in the past week. ')
  }

  if (input.stepsToday !== null) {
    out.push('Today is still unfolding: ', { b: formatNumber(input.stepsToday) }, ' steps so far.')
  } else {
    out.push('Today’s steps haven’t synced yet.')
  }
  return out
}

/** Plain text of segments (tests, aria labels). */
export const segmentsText = (segs: Segment[]) =>
  segs.map((s) => (typeof s === 'string' ? s : 'em' in s ? s.em : s.b)).join('')
