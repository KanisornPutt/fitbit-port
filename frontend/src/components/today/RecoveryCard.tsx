/* Recovery: the 0–100 score as a semicircle gauge, plus its three 0–100
   component scores, each in its metric colour, with a plain-language "why".
   Component scores map a z-score onto 0–100 where 50 = exactly your baseline
   (backend metrics/recovery.py), so <40 reads "worse than usual". */

import type { RecoveryScore } from '../../lib/api'
import { Card, CardHead, EmptyState, SectionLabel } from '../ui'
import { Icon } from '../icons'
import { type RecoveryContext, recoveryWord, subscoreWhy } from './recovery'
import { SUBSCORE_NAMES, type SubscoreKey, weakestSubscore } from './story'

const ROWS: { key: SubscoreKey; label: string; metric: 'sleep' | 'hrv' | 'heart' }[] = [
  { key: 'sleep', label: 'Sleep', metric: 'sleep' },
  { key: 'hrv', label: 'HRV', metric: 'hrv' },
  { key: 'resting_heart_rate', label: 'Resting HR', metric: 'heart' },
]

const GAUGE = { W: 180, H: 112, cx: 90, cy: 96, r: 74 }
function arc(a: number, b: number): string {
  const { cx, cy, r } = GAUGE
  const pt = (f: number) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)]
  const [x1, y1] = pt(a)
  const [x2, y2] = pt(b)
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

function Gauge({ score }: { score: number }) {
  const { W, H, cx, cy, r } = GAUGE
  const f = Math.max(0, Math.min(1, score / 100))
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-[150px] shrink-0 sm:w-[180px]"
      role="img"
      aria-label={`Recovery ${Math.round(score)} of 100`}
    >
      <path d={arc(0, 1)} fill="none" stroke="var(--track)" strokeWidth={14} strokeLinecap="round" />
      {f > 0 && <path d={arc(0, f)} fill="none" stroke="var(--main)" strokeWidth={14} strokeLinecap="round" />}
      {[0.34, 0.67].map((t) => (
        <line
          key={t}
          x1={cx - (r - 11) * Math.cos(Math.PI * t)}
          y1={cy - (r - 11) * Math.sin(Math.PI * t)}
          x2={cx - (r + 11) * Math.cos(Math.PI * t)}
          y2={cy - (r + 11) * Math.sin(Math.PI * t)}
          stroke="var(--surface)"
          strokeWidth={3}
        />
      ))}
      <text x={cx} y={cy - 12} textAnchor="middle" fontSize={48} fontWeight={800} fill="var(--fg)" fontFamily="Figtree, sans-serif" className="tabular-nums">
        {Math.round(score)}
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fontSize={13} fill="var(--fg-muted)">
        of 100
      </text>
    </svg>
  )
}

export function RecoveryCard({
  recovery,
  ctx,
  loading = false,
}: {
  recovery: RecoveryScore | undefined
  ctx: RecoveryContext
  loading?: boolean
}) {
  const ready = recovery && recovery.status !== 'insufficient_data' && recovery.score !== null
  const weakest = ready ? weakestSubscore(recovery.subscores) : null
  const weakestFlagged =
    (weakest === 'resting_heart_rate' && ctx.rhrFlagged) || (weakest === 'hrv' && ctx.hrvFlagged)

  return (
    <Card as="article" aria-labelledby="rec-h">
      <CardHead id="rec-h" title="Recovery" aside="from last synced night" />
      {loading ? (
        <p className="m-0 text-fg-muted" role="status">
          Loading your recovery score…
        </p>
      ) : !ready ? (
        <EmptyState title="Not enough data yet">
          Your recovery score needs about a week of synced nights to build a personal baseline. Keep wearing your tracker to bed.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-5">
            <Gauge score={recovery.score as number} />
            <div className="min-w-0">
              <div className="font-heading text-2xl font-bold text-main-text">{recoveryWord(recovery.score as number)}</div>
              <p className="mt-1 mb-0 max-w-[34ch] text-[0.9375rem] text-fg-muted">
                A 0–100 score blending three component scores. Each is 0–100, where 50 is your usual and higher means more recovered.
              </p>
            </div>
          </div>
          <div className="mt-5 grid max-w-[460px] gap-3.5">
            <SectionLabel className="mb-0">Component scores · 0–100</SectionLabel>
            {ROWS.map(({ key, label, metric }) => {
              const v = recovery.subscores[key]
              return (
                <div key={key} className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.25rem] items-center gap-3 sm:grid-cols-[8.5rem_minmax(0,1fr)_2.5rem]">
                  <div className="min-w-0 text-[0.9375rem] font-medium">
                    <span aria-hidden="true" className="mr-[7px] inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: `var(--c-${metric})` }} />
                    {label}
                    <small className="block text-sm font-normal text-fg-muted">
                      {v === null ? 'no reading' : subscoreWhy(key, v, ctx)}
                    </small>
                  </div>
                  <div
                    className="relative h-2.5 overflow-hidden rounded-full bg-track"
                    role="img"
                    aria-label={v === null ? `${label} score unavailable` : `${label} score ${Math.round(v)} of 100`}
                  >
                    {v !== null && (
                      <i className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${v}%`, background: `var(--c-${metric})` }} />
                    )}
                    {/* 50 = your usual */}
                    <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-0.5 bg-surface" />
                  </div>
                  <div className="text-right font-heading font-bold tabular-nums" style={{ color: `var(--c-${metric}-text)` }}>
                    {v === null ? '—' : Math.round(v)}
                  </div>
                </div>
              )
            })}
            {weakest && (
              <p className={`m-0 flex items-start gap-1.5 text-sm ${weakestFlagged ? 'text-attention-text' : 'text-fg-muted'}`}>
                <Icon name="down" size={16} className="mt-0.5 shrink-0" />
                <span>
                  {SUBSCORE_NAMES[weakest][0].toUpperCase() + SUBSCORE_NAMES[weakest].slice(1)} is the score pulling recovery down.
                </span>
              </p>
            )}
          </div>
        </>
      )}
    </Card>
  )
}
