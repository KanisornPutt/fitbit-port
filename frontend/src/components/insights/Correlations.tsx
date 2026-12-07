/* FR-018 journal correlations. Until enough entries exist, the ten identical
   "not enough data" rows collapse into ONE progress element that says what
   will appear; computed correlations show as a strength bar on a −1…+1 scale. */

import type { JournalCorrelation } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead, ProgressBar } from '../ui'


const FACTOR_LABELS: Record<string, string> = {
  caffeine: 'Caffeine',
  alcohol: 'Alcohol',
  late_meal: 'Late meal',
  stress: 'Stress',
  gym: 'Gym',
}

const CORRELATION_METRIC_LABELS: Record<string, string> = {
  heart_rate_variability_ms: 'next-night HRV',
  resting_heart_rate_bpm: 'next-night resting heart rate',
}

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

function CorrelationBar({ c }: { c: JournalCorrelation & { r: number } }) {
  const half = Math.min(1, Math.abs(c.r)) * 50
  const strong = Math.abs(c.r) >= 0.3
  return (
    <li className="grid grid-cols-1 gap-x-4 gap-y-1.5 border-b border-border py-3 last:border-0 sm:grid-cols-[minmax(0,15rem)_minmax(6rem,1fr)_auto] sm:items-center">
      <span className="font-medium">
        {FACTOR_LABELS[c.factor] ?? c.factor} → {CORRELATION_METRIC_LABELS[c.metric] ?? c.metric}
      </span>
      <div className="relative h-2.5 rounded-full bg-track" aria-hidden="true">
        <span className="absolute -top-1 -bottom-1 left-1/2 w-px bg-rule-strong" />
        <span
          className="absolute top-0 bottom-0 rounded-full"
          style={{
            width: `${Math.max(half, 1.5)}%`,
            left: c.r >= 0 ? '50%' : `${50 - half}%`,
            background: strong ? 'var(--ink-text)' : 'var(--rule-strong)',
          }}
        />
      </div>
      <span className="text-sm whitespace-nowrap">
        <b className={strong ? 'text-ink-text' : 'text-fg'}>
          {strengthLabel(c.r)}, {c.r > 0 ? 'higher' : 'lower'}
        </b>{' '}
        <span className="text-fg-muted">
          r={formatNumber(c.r, 2).replace('-', '−')} · n={c.n}
        </span>
      </span>
    </li>
  )
}

export function CorrelationsCard({ correlations, minEntries }: { correlations: JournalCorrelation[]; minEntries: number }) {
  const ready = correlations.filter((c): c is JournalCorrelation & { r: number } => c.sufficient && c.r !== null)
  const pending = correlations.filter((c) => !c.sufficient || c.r === null)
  const entries = correlations.reduce((m, c) => Math.max(m, c.n), 0)
  const factors = [...new Set(pending.map((c) => FACTOR_LABELS[c.factor] ?? c.factor))]
  const metrics = [...new Set(pending.map((c) => CORRELATION_METRIC_LABELS[c.metric] ?? c.metric))]
  const remaining = Math.max(0, minEntries - entries)

  return (
    <Card as="section" aria-labelledby="correlations-h" className="@[704px]:col-span-2">
      <CardHead
        id="correlations-h"
        title="Journal correlations"
        aside="the day before → the next night"
        ask={makePin(
          'Journal correlations',
          ready.length
            ? Object.fromEntries(
                ready.map((c) => [`${FACTOR_LABELS[c.factor] ?? c.factor} → ${CORRELATION_METRIC_LABELS[c.metric] ?? c.metric}`, `r ${c.r.toFixed(2)} (${c.n} days)`]),
              )
            : { journal_entries: entries, needed: minEntries, status: 'not enough entries yet' },
          { metric: 'journal_correlations', range: 'the day before → the next night' },
        )}
      />
      {ready.length > 0 && (
        <ul className="m-0 mb-4 max-w-[52rem] list-none p-0" aria-label="Computed correlations">
          {ready.map((c) => (
            <CorrelationBar key={`${c.factor}-${c.metric}`} c={c} />
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <div className="grid gap-3" data-testid="correlation-progress">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="m-0 font-heading text-lg font-bold">
              {entries} of {minEntries} journal entries
              <span className="font-normal text-fg-muted"> — correlations unlock at {minEntries}</span>
            </p>
            {remaining > 0 && <span className="text-sm text-fg-muted">{remaining} to go</span>}
          </div>
          <ProgressBar progress={entries / minEntries} color="var(--main)" />
          <p className="m-0 max-w-[62ch] text-[0.9375rem] text-fg-muted">
            Then this shows whether {listJoin(factors.map((f) => f.toLowerCase()), 'or')} on a given day moves your{' '}
            {listJoin(metrics)} ({pending.length} pairs). Held back until then so a handful of days isn't over-read.
          </p>
        </div>
      )}
    </Card>
  )
}
