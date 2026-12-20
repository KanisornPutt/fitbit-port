/* Today → the Heart load card (0.13, "Compact", built like Steps): title (links to the Activity card) + Ask,
   an 88px plum ring with the % of your usual week (a darker second lap above 100%), the week's total with
   "of N usual · N to go" and the status chip, then this week's day bars with your usual day as a dashed line.
   Heart load has its own colour (plum, --c-load); the status keeps its colour in the chip. */

import { Link } from 'react-router'
import type { HeartLoadWeek } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { makePin } from '../../lib/pins'
import { Card, CardHead } from '../ui'
import { CompactWeekBars } from '../today/CompactWeekBars'
import { HeartRing } from './HeartRing'
import { StatusChip } from './StatusChip'
import { STATUS_INFO, daysLeftText, pctText } from './heartLoadModel'

const R = (n: number) => formatNumber(Math.round(n))

export function HeartLoadTile({ week, today }: { week: HeartLoadWeek | undefined; today: string }) {
  if (!week) return null
  const status = week.status
  const pct = week.pct
  const usualDay = week.target !== null ? week.target / 7 : null
  const toGo = week.to_go !== null && week.to_go > 0 ? `${R(week.to_go)} to go` : week.target !== null ? 'usual week reached' : null
  const days = week.days.map((d) => ({ date: d.date, value: d.date > today ? null : d.load }))
  return (
    <Card as="article" aria-labelledby="hl-tile-h">
      <CardHead
        id="hl-tile-h"
        title={
          <Link
            to={{ pathname: '/activity', hash: '#heart-load' }}
            data-testid="hl-tile"
            aria-label={`Heart load, this week: ${pct === null ? 'no target yet' : `${pctText(pct)} of your usual${status ? `, ${STATUS_INFO[status].label}` : ''}`}. Open on Activity`}
            className="inline-flex min-h-11 items-center text-fg no-underline decoration-2 underline-offset-4 outline-offset-2 hover:underline"
          >
            Heart load · this week
          </Link>
        }
        ask={makePin(
          'Heart load · this week',
          {
            week_total: Math.round(week.total),
            usual_week: week.target !== null ? Math.round(week.target) : null,
            percent_of_usual: pct,
            status: status ? STATUS_INFO[status].label : null,
            days_left: week.partial ? week.days_left : null,
          },
          { metric: 'heart_load', range: `${week.start}..${week.end}` },
        )}
      />
      <div className="flex items-center gap-4">
        <HeartRing pct={pct} status={status} size={88} stroke={10} color="var(--c-load)">
          <span className="font-heading text-lg font-extrabold tabular-nums">{pct === null ? '–' : pctText(pct)}</span>
        </HeartRing>
        <div className="min-w-0 flex-1">
          <div className="font-heading text-[1.75rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">{R(week.total)}</div>
          <div className="mt-1 text-sm text-fg-muted">
            {week.target === null ? (
              'Target after 3 full weeks'
            ) : (
              <>
                of <span className="tabular-nums">{R(week.target)}</span> usual{toGo ? ` · ${toGo}` : ''}
                {week.partial ? ` · ${daysLeftText(week.days_left)}` : ''}
              </>
            )}
          </div>
          {status && (
            <div className="mt-1.5">
              <StatusChip status={status} small>
                {week.partial ? `Heading for: ${STATUS_INFO[status].label}` : STATUS_INFO[status].label}
              </StatusChip>
            </div>
          )}
        </div>
      </div>
      <div className="mt-3">
        <CompactWeekBars
          days={days}
          today={today}
          color="var(--c-load)"
          line={usualDay}
          lineLabel={usualDay !== null ? `usual day ${R(usualDay)}` : ''}
          name="Heart load"
          label={`Heart load by day this week${usualDay !== null ? `, against your usual day of ${R(usualDay)}` : ''}`}
          format={(v) => R(v)}
        />
      </div>
    </Card>
  )
}
