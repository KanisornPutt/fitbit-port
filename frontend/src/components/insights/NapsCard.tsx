/* RN-04 (naps): days with a nap against days without, on the night before and that
   morning's recovery. Only "clear" findings (RH-06) are stated; naps are never counted in
   sleep figures. Same data the coach's get_insights reads. */

import type { NapPatterns } from '../../lib/api'
import { formatDuration } from '../../lib/duration'
import { Card, CardHead } from '../ui'

const WORDS: Record<string, { what: string; when: string; fmt: (v: number) => string; lowerWord: string; higherWord: string }> = {
  asleep_minutes: { what: 'time asleep', when: 'the night before', fmt: (v) => formatDuration(Math.round(v)), lowerWord: 'shorter', higherWord: 'longer' },
  sleep_score: { what: 'sleep score', when: 'the night before', fmt: (v) => `${Math.round(v)} points`, lowerWord: 'lower', higherWord: 'higher' },
  recovery: { what: 'recovery', when: 'that morning', fmt: (v) => `${Math.round(v)} points`, lowerWord: 'lower', higherWord: 'higher' },
}

export function napFindings(naps: NapPatterns): string[] {
  return naps.rows
    .filter((r) => r.clear && r.diff !== null && WORDS[r.metric])
    .map((r) => {
      const w = WORDS[r.metric]
      const d = r.diff as number
      return `On nap days, ${w.what} ${w.when} tends to be ${w.fmt(Math.abs(d))} ${d < 0 ? w.lowerWord : w.higherWord} (${r.n_yes} nap days vs ${r.n_no} without).`
    })
}

export function NapsCard({ naps }: { naps: NapPatterns | undefined }) {
  if (!naps) return null
  const findings = napFindings(naps)
  const enough = naps.rows.some((r) => r.sufficient)
  return (
    <Card as="section" aria-labelledby="naps-h" data-testid="naps-card">
      <CardHead id="naps-h" title="Naps" />
      <p className="m-0 text-fg-muted">
        {naps.nap_days === 0
          ? 'No naps recorded recently.'
          : `${naps.nap_days} ${naps.nap_days === 1 ? 'day' : 'days'} with a nap out of ${naps.days} with sleep data. Naps aren't counted in your sleep figures.`}
      </p>
      {findings.length > 0 ? (
        <ul className="m-0 mt-3 grid gap-2 pl-[18px]">
          {findings.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : (
        naps.nap_days > 0 && (
          <p className="m-0 mt-3">
            {enough
              ? 'No clear link yet between naps and the night before or your recovery.'
              : 'Not enough nap days yet to look for a pattern (it needs 5 days with a nap and 5 without).'}
          </p>
        )
      )}
      {findings.length > 0 && <p className="m-0 mt-3 text-sm text-fg-muted">A pattern in your own data, not proof of cause. A nap after a short night may be your body catching up.</p>}
    </Card>
  )
}
