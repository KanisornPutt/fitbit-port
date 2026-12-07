/* Recent sessions as compact rows (backlog item 7): date, NIGHT/NAP tag,
   clock span, a stage bar whose length is time in bed (with the goal dashed),
   and the duration. */

import { useState } from 'react'
import type { SleepSummary } from '../../lib/api'
import { formatClock, formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { Card, CardHead } from '../ui'
import { type Night, isNap } from './sleepModel'
import { StageBar, StageLegend } from './StageBar'

const COLS = '@[704px]:grid-cols-[8rem_4.25rem_10.5rem_minmax(0,1fr)_4.5rem]'
const PAGE = 8

export function RecentSessions({ sessions, nights, goal }: { sessions: SleepSummary[]; nights: Record<string, Night>; goal: number }) {
  const [shown, setShown] = useState(PAGE)
  const recent = sessions.slice(0, shown)
  const maxMin = Math.max(11 * 60, ...recent.map((s) => s.duration_minutes))
  const scaleHours = Array.from({ length: Math.floor(maxMin / 120) + 1 }, (_, i) => i * 2)

  return (
    <Card as="article" aria-labelledby="ses-h">
      <CardHead id="ses-h" title="Recent sessions" aside={<>bar length = time in bed · dashed line = {formatDuration(goal)}</>} />
      {sessions.length === 0 ? (
        <p className="m-0 text-fg-muted">No sleep sessions synced yet.</p>
      ) : (
        <>
          <div aria-hidden="true" className={`hidden gap-4 text-[0.8125rem] text-fg-muted @[704px]:grid ${COLS}`}>
            <span />
            <span />
            <span />
            <div className="relative h-[18px] max-w-[520px]">
              {scaleHours.map((hh) => (
                <span key={hh} className="absolute -translate-x-1/2" style={{ left: `${((hh * 60) / maxMin) * 100}%` }}>
                  {hh}h
                </span>
              ))}
            </div>
            <span />
          </div>
          <ul className="m-0 list-none p-0">
            {recent.map((s) => {
              const nap = isNap(s, nights)
              return (
                <li
                  key={s.id}
                  className={`grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1.5 border-t border-border py-3 first:border-t-0 @[704px]:gap-4 ${COLS}`}
                >
                  <div className="font-semibold tabular-nums">{formatDay(s.night_date)}</div>
                  <div>
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-center text-[0.8125rem] font-bold tracking-[0.04em] uppercase ${
                        nap ? 'bg-main-tint text-main-text' : 'bg-ink-tint text-ink-text'
                      }`}
                    >
                      {nap ? 'Nap' : 'Night'}
                    </span>
                  </div>
                  <div className="order-3 col-span-full text-[0.9375rem] text-fg-muted tabular-nums @[704px]:order-none @[704px]:col-span-1">
                    {formatClock(s.start_time)} – {formatClock(s.end_time)}
                  </div>
                  <div className="relative order-4 col-span-full h-4 max-w-[520px] @[704px]:order-none @[704px]:col-span-1">
                    <div style={{ width: `${(s.duration_minutes / maxMin) * 100}%` }}>
                      <StageBar session={s} height={16} />
                    </div>
                    <span
                      aria-hidden="true"
                      className="absolute -top-[5px] -bottom-[5px] w-0 border-l-2 border-dashed border-ink-text"
                      style={{ left: `${(goal / maxMin) * 100}%` }}
                    />
                  </div>
                  <div className="text-right font-heading font-bold tabular-nums">{formatDuration(s.duration_minutes)}</div>
                </li>
              )
            })}
          </ul>
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
            <StageLegend />
            {sessions.length > shown && (
              <button
                type="button"
                onClick={() => setShown((n) => n + PAGE)}
                className="min-h-11 rounded-full border border-rule px-4 font-semibold text-main-text hover:bg-surface-2"
              >
                Show more
              </button>
            )}
          </div>
        </>
      )}
    </Card>
  )
}
