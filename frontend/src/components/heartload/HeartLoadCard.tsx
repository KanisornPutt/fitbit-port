/* Activity → "Heart load" card (0.13, option B · band bar): the week's total and "of N · %", the status chip
   ("Heading for: …" while the week runs), what is left to your usual week, the four-band bar with a marker,
   then the days as bars. ‹ › step through the weeks the API returns. Below: the D-C4 line (not Google's number)
   and a short "How heart load works" (RC-10). The page waits for the data before showing this, so nothing shifts. */

import { useState } from 'react'
import type { HeartLoadWeek } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { CountUp } from '../Motion'
import { Card, CardHead, EmptyState, Metric } from '../ui'
import { BandBar } from './BandBar'
import { DayBars } from './DayBars'
import { StatusChip } from './StatusChip'
import { pctText, statusChipText, toGoLine, weekRange } from './heartLoadModel'

export const EXPLAINER =
  "Worked out here from your heart rate: minutes above 40% of your heart-rate reserve while moving, harder minutes counting much more. Similar to Google's Cardio Load, but not the same number. Target = your average week over the previous 4 weeks."

const fmtN = (n: number) => formatNumber(Math.round(n))

function HowItWorks() {
  return (
    <details className="group mt-3 border-t border-border pt-1" data-testid="hl-how">
      <summary className="flex min-h-11 cursor-pointer items-center text-[0.9375rem] font-semibold text-main-text">How heart load works</summary>
      <div className="grid gap-3 pb-1 text-sm text-fg-muted">
        <p className="m-0">
          <b className="font-semibold text-fg">What it counts.</b> Every minute of the day at 40% of your heart-rate reserve or more (Fitbit's light zone) that
          comes with movement or a workout. Harder minutes count much more than their share. Sitting with a stress-raised heart rate doesn't count.
        </p>
        <p className="m-0">
          <b className="font-semibold text-fg">Your target.</b> Your average week over the previous 4 full weeks (Monday to Sunday), once there are 3 full
          weeks. A week with almost no heart-rate data is left out. After a break it comes down slowly.
        </p>
        <p className="m-0">
          <b className="font-semibold text-fg">The statuses.</b> Under 80% of your target: under your usual. 80–110%: maintaining. 110–150%: building
          fitness. Over 150%: too much too fast, when the risk of overdoing it rises. During the week it shows the status you are heading for; it is final on
          Sunday night.
        </p>
        <p className="m-0">
          <b className="font-semibold text-fg">The limits.</b> A model, not a measurement: read it against your own usual week, not against other people or
          Google. The trend over weeks matters more than any one number. It is less reliable for strength training and very hard intervals (wrist heart
          rate), with heart-rate medication, or with a wrong max heart rate (set your own in Settings if you know it). Days without minute data count as
          unknown, which lowers a week's total.
        </p>
      </div>
    </details>
  )
}

function WeekBody({ week, todayKey }: { week: HeartLoadWeek; todayKey: string }) {
  const chip = statusChipText(week)
  const toGo = toGoLine(week)
  return (
    <>
      <div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <Metric className="text-[2.125rem] leading-tight">
            <CountUp value={week.total} format={fmtN} />
          </Metric>
          <span className="text-sm text-fg-muted" data-testid="hl-of">
            {week.target !== null ? (
              <>
                of <b className="font-heading font-semibold text-fg tabular-nums">{fmtN(week.target)}</b> · <b className="font-heading font-semibold text-fg tabular-nums">{pctText(week.pct)}</b>
              </>
            ) : (
              'no target yet'
            )}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {week.status && chip ? <StatusChip status={week.status}>{chip}</StatusChip> : <span className="text-sm font-semibold text-fg-muted">Target after 3 full weeks</span>}
        </div>
        {toGo && <p className="m-0 mt-1.5 text-sm text-fg-muted">{toGo}</p>}
      </div>
      {week.target !== null && week.pct !== null && (
        <div className="my-3">
          <BandBar pct={week.pct} status={week.status} partial={week.partial} />
        </div>
      )}
      <div className={week.target === null ? 'mt-3' : undefined}>
        <DayBars week={week} todayKey={todayKey} />
      </div>
    </>
  )
}

export function HeartLoadCard({ weeks, todayKey, className }: { weeks: HeartLoadWeek[]; todayKey: string; className?: string }) {
  const [picked, setPicked] = useState<number | null>(null)
  const idx = Math.min(picked ?? weeks.length - 1, weeks.length - 1)
  const week = weeks[idx]
  const isCurrent = idx === weeks.length - 1
  const ask = week
    ? makePin(
        `Heart load · ${isCurrent ? 'this week' : weekRange(week)}`,
        { total: Math.round(week.total), target: week.target !== null ? Math.round(week.target) : null, percent: week.pct !== null ? Math.round(week.pct) : null, status: week.status },
        { metric: 'heart_load', range: `${week.start} to ${week.end}` },
      )
    : undefined
  return (
    <Card as="article" id="heart-load" aria-labelledby="hl-h" className={className}>
      <CardHead
        id="hl-h"
        title="Heart load"
        ask={ask}
        aside={
          week && (
            <div className="flex items-center gap-1" data-testid="hl-nav">
              <button
                type="button"
                aria-label="Previous week"
                disabled={idx === 0}
                onClick={() => setPicked(idx - 1)}
                className="grid min-h-11 min-w-11 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-fg disabled:opacity-40"
              >
                ‹
              </button>
              <b className="min-w-[8.5rem] text-center font-heading text-sm font-semibold text-fg tabular-nums" aria-live="polite">
                {isCurrent ? 'This week' : weekRange(week)}
              </b>
              <button
                type="button"
                aria-label="Next week"
                disabled={isCurrent}
                onClick={() => setPicked(idx + 1)}
                className="grid min-h-11 min-w-11 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-fg disabled:opacity-40"
              >
                ›
              </button>
            </div>
          )
        }
      />
      {week ? <WeekBody key={week.start} week={week} todayKey={todayKey} /> : <EmptyState title="No heart load yet">It is worked out from your heart rate once some minutes have synced.</EmptyState>}
      <p className="m-0 mt-3 border-t border-border pt-3 text-sm text-fg-muted" data-testid="hl-info">
        {EXPLAINER}
      </p>
      <HowItWorks />
    </Card>
  )
}
