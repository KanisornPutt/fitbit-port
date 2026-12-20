/* Today → the heart-load ring tile (0.13): a small ring that fills to your usual week, "Heart load · this week",
   the %, "of your usual" and the status chip. The whole tile links to the Activity card. */

import { Link } from 'react-router'
import type { HeartLoadWeek } from '../../lib/api'
import { Card } from '../ui'
import { HeartRing } from './HeartRing'
import { StatusChip } from './StatusChip'
import { STATUS_INFO, pctText } from './heartLoadModel'

export function HeartLoadTile({ week }: { week: HeartLoadWeek | undefined }) {
  const status = week?.status ?? null
  const pct = week?.pct ?? null
  return (
    <Card as="article" aria-labelledby="hl-tile-h" className="p-0!">
      <Link
        to={{ pathname: '/activity', hash: '#heart-load' }}
        aria-label={`Heart load, this week: ${pct === null ? 'no target yet' : `${pctText(pct)} of your usual${status ? `, ${STATUS_INFO[status].label}` : ''}`}. Open on Activity`}
        className="flex min-h-11 items-center gap-4 rounded-card p-[18px] text-fg no-underline outline-offset-2 md:px-6"
        data-testid="hl-tile"
      >
        <HeartRing pct={pct} status={status} />
        <div className="min-w-0">
          <h2 id="hl-tile-h" className="m-0 font-heading text-sm font-semibold text-fg-muted">
            Heart load · this week
          </h2>
          {pct !== null ? (
            <div>
              <b className="font-heading text-[1.5rem] font-bold tabular-nums">{pctText(pct)}</b> <span className="text-sm text-fg-muted">of your usual</span>
            </div>
          ) : (
            <div className="text-sm text-fg-muted">Target after 3 full weeks</div>
          )}
          {status && (
            <div className="mt-1">
              <StatusChip status={status} small>
                {week?.partial ? `Heading for: ${STATUS_INFO[status].label}` : STATUS_INFO[status].label}
              </StatusChip>
            </div>
          )}
        </div>
      </Link>
    </Card>
  )
}
