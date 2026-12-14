/* "Last 7 nights" for the score (release 0.11, direction D): a ring per night
   (tap selects the night, the same selection the calendar uses), the 7-night
   average and best, how many points each part kept over the week, and the
   weakest part. Nights without a score show an empty ring. */

import type { ReactNode } from 'react'
import type { SleepPartKey, SleepQuality7d } from '../../lib/api'
import { formatDay, parseDateKey } from '../../lib/dates'
import { growProps, useInnerMotion } from '../../lib/motion'
import { Card, CardHead } from '../ui'
import { MiniRing } from './ScoreDial'
import { BAND_FILL, PART_META, bandOf, partMeta } from './quality'
import type { Night } from './sleepModel'

function PartKept({ label, pct, color, i }: { label: string; pct: number; color: string; i: number }) {
  const grow = growProps(useInnerMotion(), i, 'x')
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)_3rem] items-center gap-2.5 py-0.5 text-[0.9375rem]">
      <span>{label}</span>
      <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
        <i className={`block h-full rounded-full ${grow.className ?? ''}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color, ...grow.style }} />
      </div>
      <span className="text-right font-heading font-bold tabular-nums">{Math.round(pct)}%</span>
    </div>
  )
}

export function SleepWeekCard({
  dates,
  nights,
  selected,
  onSelect,
  quality7d,
  bare = false,
}: {
  /** Oldest first. */
  dates: string[]
  nights: Record<string, Night>
  selected: string | null
  onSelect: (date: string) => void
  quality7d: SleepQuality7d | null | undefined
  /** Render inside another card ("The past seven nights") under a rule, not as its own card. */
  bare?: boolean
}) {
  const scoreOf = (d: string) => nights[d]?.main.quality?.score ?? null
  const q = quality7d
  const parts = PART_META.map((m) => ({ ...m, pct: q?.part_pct?.[m.key] ?? null })).filter((p): p is typeof p & { pct: number } => p.pct != null)
  const weakest = q?.weakest_part ? partMeta(q.weakest_part) : undefined
  const weakestPct = weakest ? (q?.part_pct?.[weakest.key as SleepPartKey] ?? null) : null
  const any = dates.some((d) => scoreOf(d) != null)
  // A plain function, not a component, so switching wrappers never remounts the rings.
  const wrap = (children: ReactNode) =>
    bare ? (
      <section aria-labelledby="week-score-h">{children}</section>
    ) : (
      <Card as="article" aria-labelledby="week-score-h" className="flex h-full flex-col">
        {children}
      </Card>
    )

  return (
    wrap(
      <>
      {bare ? (
        <div className="mt-6 mb-3 flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border pt-5">
          <h3 id="week-score-h" className="m-0 font-heading text-lg font-bold">
            Sleep scores
          </h3>
          <span className="text-sm text-fg-muted">Tap a night to open it</span>
        </div>
      ) : (
        <CardHead id="week-score-h" title="Last 7 nights" aside="Tap a night to open it" />
      )}
      {/* On a phone the row borrows the card's side padding and drops the gaps, so each of
          the seven nights is at least 44 px wide to tap (ui-check, 2026-12-14). */}
      <div className="-mx-2 grid gap-0 text-center sm:mx-0 sm:gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, dates.length)}, minmax(0, 1fr))` }}>
        {dates.map((d) => {
          const s = scoreOf(d)
          const band = bandOf(s)
          const on = d === selected
          const day = parseDateKey(d).toLocaleDateString('en-US', { weekday: 'short' })
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelect(d)}
              aria-pressed={on}
              aria-label={`${formatDay(d)}: ${s != null ? `score ${s}, ${band}` : 'no score'}`}
              className={`flex min-h-11 cursor-pointer flex-col items-center gap-1 rounded-xl border-0 bg-transparent px-0 py-1 text-fg hover:bg-surface-2 ${on ? 'bg-surface-2' : ''}`}
            >
              <MiniRing score={s} color={band ? BAND_FILL[band] : 'var(--rule)'} />
              <span className={`text-sm ${on ? 'font-bold' : 'text-fg-muted'}`}>{day}</span>
            </button>
          )
        })}
      </div>
      {!any && <p className="mt-3 mb-0 text-sm text-fg-muted">None of these nights has a score yet.</p>}
      {q && q.avg_score != null && (
        <>
          <hr className="mt-3.5 mb-2.5 border-0 border-t border-border" />
          <div className="mb-2 text-[0.9375rem]">
            <b>7-night average {Math.round(q.avg_score)}</b>
            {q.best && (
              <span className="text-fg-muted">
                {' '}
                · best {q.best.score} on {formatDay(q.best.night_date)}
              </span>
            )}
            {q.nights_scored < dates.length && <span className="text-fg-muted"> · {q.nights_scored} of {dates.length} nights scored</span>}
          </div>
          {parts.length > 0 && (
            <>
              <div className="mb-0.5 text-sm text-fg-muted">Points kept per part, these 7 nights</div>
              {parts.map((p, i) => (
                <PartKept key={p.key} label={p.label} pct={p.pct} color={p.color} i={i} />
              ))}
            </>
          )}
          {weakest && weakestPct != null && (
            <p className="mt-2.5 mb-0 text-[0.9375rem]">
              Your weakest part this week is <b>{weakest.label.toLowerCase()}</b> ({Math.round(weakestPct)}% of its points).
            </p>
          )}
        </>
      )}
      </>,
    )
  )
}
