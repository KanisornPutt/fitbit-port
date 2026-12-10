/* FR-018 / RH-04 "What moves your HRV". Each finding is one plain sentence
   ("After workout days, your HRV averaged 8 ms higher (24 nights vs 41)") with
   a strength bar; r and n live in a tooltip. Findings come from the journal and
   from data we already store (workouts, sleep, activity). A factor stays locked
   until it has enough "yes" and "no" nights. Locked journal factors collapse
   into ONE progress element. Wording is about patterns, never causes.
   RH-06: only "clear" findings show (they beat chance and the difference is big
   enough); the rest fold into one "no clear link yet" line with a Show toggle. */

import { useId, useState } from 'react'
import type { JournalCorrelation } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { makePin } from '../../lib/pins'
import { InfoTip } from '../InfoTip'
import { Card, CardHead, ProgressBar } from '../ui'

const FACTOR_LABELS: Record<string, string> = {
  caffeine: 'Caffeine',
  alcohol: 'Alcohol',
  late_meal: 'Late meal',
  stress: 'Stress',
  gym: 'Gym',
  workout_day: 'Workout day',
  very_active_day: 'Very active day',
  short_sleep: 'Short sleep',
  late_bedtime: 'Late bedtime',
}

/** "After …" phrase per factor; sleep factors are about the same night. */
const FACTOR_PHRASES: Record<string, { phrase: string; sameNight: boolean }> = {
  caffeine: { phrase: 'days with caffeine', sameNight: false },
  alcohol: { phrase: 'days with alcohol', sameNight: false },
  late_meal: { phrase: 'days with a late meal', sameNight: false },
  stress: { phrase: 'stressful days', sameNight: false },
  gym: { phrase: 'gym days', sameNight: false },
  workout_day: { phrase: 'workout days', sameNight: false },
  very_active_day: { phrase: 'very active days', sameNight: false },
  short_sleep: { phrase: 'a short night', sameNight: true },
  late_bedtime: { phrase: 'a late bedtime', sameNight: true },
}

const METRIC_WORDS: Record<string, { noun: string; unit: string }> = {
  heart_rate_variability_ms: { noun: 'HRV', unit: 'ms' },
  resting_heart_rate_bpm: { noun: 'resting heart rate', unit: 'bpm' },
}

type Ready = JournalCorrelation & { r: number }

function strengthLabel(r: number): string {
  const abs = Math.abs(r)
  if (abs >= 0.5) return 'strong'
  if (abs >= 0.3) return 'moderate'
  return 'weak'
}

function listJoin(words: string[], last = 'and'): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`
}

const labelOf = (c: JournalCorrelation) => FACTOR_LABELS[c.factor] ?? c.factor

/** "After workout days, your HRV averaged 8 ms higher (24 nights vs 41)." */
function findingSentence(c: JournalCorrelation): string {
  const f = FACTOR_PHRASES[c.factor] ?? { phrase: labelOf(c).toLowerCase(), sameNight: false }
  const m = METRIC_WORDS[c.metric] ?? { noun: c.metric, unit: '' }
  const abs = Math.abs(c.diff ?? 0)
  const size = abs < 10 ? formatNumber(abs, 1).replace(/\.0$/, '') : formatNumber(abs, 0)
  const move =
    c.diff === null || Math.round(abs * 10) === 0
      ? 'was about the same'
      : `averaged ${size} ${m.unit} ${c.diff > 0 ? 'higher' : 'lower'}`
  const when = f.sameNight ? `${m.noun} that night` : m.noun
  return `After ${f.phrase}, your ${when} ${move} (${c.n_yes} nights vs ${c.n_no}).`
}

function FindingRow({ c, i, muted = false }: { c: Ready; i: number; muted?: boolean }) {
  const grow = growProps(useInnerMotion(), i, 'x')
  const half = Math.min(1, Math.abs(c.r)) * 50
  const strong = !muted && Math.abs(c.r) >= 0.3
  return (
    <li className={`grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-border py-3 last:border-0 sm:grid-cols-[minmax(0,1fr)_minmax(6rem,10rem)_auto] sm:items-center${muted ? ' text-fg-muted' : ''}`}>
      <span>
        <span className={muted ? '' : 'font-medium'}>{findingSentence(c)}</span>
        {c.source === 'journal' && <small className="block text-sm text-fg-muted">from your journal</small>}
      </span>
      <div className="relative h-2.5 rounded-full bg-track" aria-hidden="true">
        <span className="absolute -top-1 -bottom-1 left-1/2 w-px bg-rule-strong" />
        <span
          className={`absolute top-0 bottom-0 rounded-full ${grow.className ?? ''}`}
          style={{
            ...grow.style,
            transformOrigin: c.r >= 0 ? 'left center' : 'right center',
            width: `${Math.max(half, 1.5)}%`,
            left: c.r >= 0 ? '50%' : `${50 - half}%`,
            background: strong ? 'var(--ink-text)' : 'var(--rule-strong)',
          }}
        />
      </div>
      <span className="flex items-center gap-1.5 text-sm whitespace-nowrap">
        <b className={muted ? 'font-medium text-fg-muted' : strong ? 'text-ink-text' : 'text-fg'}>{muted ? 'no clear link' : strengthLabel(c.r)}</b>
        <InfoTip label={`Details for ${labelOf(c).toLowerCase()}`} align="end">
          Strength of the pattern: r = {formatNumber(c.r, 2).replace('-', '−')} over {c.n} nights. Closer to ±1 is stronger; near 0 is weak.
          {muted && ` With ${c.n} nights, chance alone often gives up to about ±${formatNumber(1.96 / Math.sqrt(c.n), 2)}, so this isn't shown as a finding.`}
        </InfoTip>
      </span>
    </li>
  )
}

/** Which side is short, and how many nights it has. */
function shortSide(c: JournalCorrelation, min: number) {
  const yesShort = c.n_yes < min
  return { yesShort, have: yesShort ? c.n_yes : c.n_no }
}

export function CorrelationsCard({
  correlations,
  minEntries,
  minPerGroup = 5,
}: {
  correlations: JournalCorrelation[]
  minEntries: number
  minPerGroup?: number
}) {
  const [showUnclear, setShowUnclear] = useState(false)
  const unclearId = useId()
  const isJournal = (c: JournalCorrelation) => (c.source ?? 'journal') === 'journal'
  const computed = correlations
    .filter((c): c is Ready => c.sufficient && c.r !== null)
    .sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
  // `clear` missing (older API) counts as clear, so nothing silently disappears.
  const ready = computed.filter((c) => c.clear ?? true)
  const unclear = computed.filter((c) => c.clear === false)
  const pending = correlations.filter((c) => !c.sufficient || c.r === null)
  const entries = correlations.filter(isJournal).reduce((m, c) => Math.max(m, c.n), 0)
  // Journal factors while the journal as a whole is too short: one progress line.
  const journalWaiting = pending.filter((c) => isJournal(c) && entries < minEntries)
  // Everything else locked is short of "yes" or "no" nights: one row per factor.
  const gap = (x: JournalCorrelation) => Math.max(0, minPerGroup - x.n_yes) + Math.max(0, minPerGroup - x.n_no)
  const lockedByFactor = new Map<string, JournalCorrelation>()
  for (const c of pending.filter((p) => !journalWaiting.includes(p))) {
    const prev = lockedByFactor.get(c.factor)
    if (!prev || gap(c) < gap(prev)) lockedByFactor.set(c.factor, c)
  }
  const locked = [...lockedByFactor.values()]
  const factors = [...new Set(journalWaiting.map(labelOf))]
  const metrics = [...new Set(journalWaiting.map((c) => METRIC_WORDS[c.metric]?.noun ?? c.metric))]
  const remaining = Math.max(0, minEntries - entries)

  return (
    <Card as="section" aria-labelledby="correlations-h" className="@[704px]:col-span-2">
      <CardHead
        id="correlations-h"
        title="What moves your HRV"
        aside="patterns in your own data"
        ask={makePin(
          'What moves your HRV',
          ready.length
            ? Object.fromEntries(ready.map((c) => [`${labelOf(c)} → ${METRIC_WORDS[c.metric]?.noun ?? c.metric}`, findingSentence(c)]))
            : { journal_entries: entries, needed: minEntries, status: 'not enough data yet' },
          { metric: 'journal_correlations', range: 'patterns in your own data' },
        )}
      />
      {ready.length > 0 && (
        <ul className="m-0 mb-4 list-none p-0" aria-label="Findings">
          {ready.map((c, i) => (
            <FindingRow key={`${c.factor}-${c.metric}`} c={c} i={i} />
          ))}
        </ul>
      )}
      {unclear.length > 0 && (
        <div className="mb-4" data-testid="unclear-findings">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="m-0 text-[0.9375rem] text-fg-muted">
              {ready.length === 0 && <b className="text-fg">No clear link yet. </b>}
              {unclear.length} {ready.length > 0 ? 'other ' : ''}
              {unclear.length === 1 ? 'pattern' : 'patterns'} checked, too weak to tell from chance.
            </p>
            <button
              type="button"
              className="min-h-11 text-sm font-medium text-ink-text underline underline-offset-2"
              aria-expanded={showUnclear}
              aria-controls={unclearId}
              onClick={() => setShowUnclear((v) => !v)}
            >
              {showUnclear ? 'Hide them' : 'Show them'}
            </button>
          </div>
          {showUnclear && (
            <ul id={unclearId} className="m-0 list-none p-0" aria-label="Patterns with no clear link">
              {unclear.map((c, i) => (
                <FindingRow key={`${c.factor}-${c.metric}`} c={c} i={i} muted />
              ))}
            </ul>
          )}
        </div>
      )}
      {(journalWaiting.length > 0 || locked.length > 0) && (
        <div className="grid gap-3" data-testid="correlation-progress">
          {journalWaiting.length > 0 && (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="m-0 font-heading text-lg font-bold">
                  {entries} of {minEntries} journal entries
                  <span className="font-normal text-fg-muted"> — journal findings unlock at {minEntries}</span>
                </p>
                {remaining > 0 && <span className="text-sm text-fg-muted">{remaining} to go</span>}
              </div>
              <ProgressBar progress={entries / minEntries} color="var(--main)" />
              <p className="m-0 max-w-[62ch] text-[0.9375rem] text-fg-muted">
                Then this shows how {listJoin(factors.map((f) => f.toLowerCase()), 'or')} lines up with your {listJoin(metrics)} the next night ({journalWaiting.length} pairs).
                Held back until then so a handful of days isn't over-read.
              </p>
            </>
          )}
          {locked.length > 0 && (
            <ul className="m-0 grid list-none gap-2.5 p-0" aria-label="Locked findings">
              {locked.map((c) => {
                const { yesShort, have } = shortSide(c, minPerGroup)
                return (
                  <li key={c.factor} className="grid gap-1 text-[0.9375rem] text-fg-muted">
                    <span>
                      {labelOf(c)}: {have} of {minPerGroup} {yesShort ? 'nights' : 'nights without it'} needed
                      {isJournal(c) && ' (from your journal)'}
                    </span>
                    <ProgressBar progress={have / minPerGroup} color="var(--main)" />
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      <p className="m-0 mt-3 text-sm text-fg-muted">
        Patterns in your own data, not proof of cause. Many habits are checked, so treat a single finding as worth watching.
      </p>
    </Card>
  )
}
