/* The Activity card's band bar (option B): one bar split into the four status bands (0–200% of your usual
   week), a thin fill and a marker at the week's %. Under it, the band names when the bar is wide, or only the
   80% / 110% / 150% edges when it is narrow. Over 200% the marker stops at the end and the label gets "›". */

import type { HeartLoadStatus } from '../../lib/api'
import { growProps, useInnerMotion } from '../../lib/motion'
import { useMeasuredWidth } from '../vitals/chartMath'
import { BANDS, BAR_MAX, EDGES, STATUS_INFO, barFraction, markerText, pctText } from './heartLoadModel'

/** Under this width the band names don't fit: show the edges instead. */
export const NARROW_BELOW = 480

export function BandBar({ pct, status, partial }: { pct: number; status: HeartLoadStatus | null; partial: boolean }) {
  const [ref, width] = useMeasuredWidth(640)
  const narrow = width < NARROW_BELOW
  const frac = barFraction(pct)
  const fill = status ? STATUS_INFO[status].fill : 'var(--st-under)'
  const grow = growProps(useInnerMotion(), 0, 'x')
  const label = `${pctText(pct)} of your usual week${status ? `: ${STATUS_INFO[status].label}${partial ? ' so far' : ''}` : ''}`
  return (
    <div ref={ref} role="img" aria-label={label} data-testid="hl-band" data-narrow={narrow || undefined} className="relative">
      <div className="relative h-14">
        {/* The label stays inside the bar's ends. */}
        <span
          data-testid="hl-marker-label"
          className="absolute top-0 -translate-x-1/2 font-heading text-sm font-bold whitespace-nowrap text-fg tabular-nums"
          style={{ left: `clamp(22px, ${frac * 100}%, calc(100% - 22px))` }}
        >
          {markerText(pct)}
        </span>
        {BANDS.map((b) => (
          <i
            key={b.status}
            aria-hidden="true"
            data-testid={`hl-band-${b.status}`}
            className="absolute top-[22px] h-4 rounded"
            style={{
              left: `${(b.from / BAR_MAX) * 100}%`,
              width: `calc(${((b.to - b.from) / BAR_MAX) * 100}% - 2px)`,
              background: `color-mix(in srgb, ${STATUS_INFO[b.status].fill} 28%, var(--surface))`,
            }}
          />
        ))}
        <i
          aria-hidden="true"
          data-testid="hl-fill"
          className={`absolute top-[26px] h-2 rounded-full ${grow.className ?? ''}`}
          style={{ left: 0, width: `${frac * 100}%`, background: fill, ...grow.style }}
        />
        <i
          aria-hidden="true"
          data-testid="hl-marker"
          className="absolute top-[18px] h-6 w-[3px] -translate-x-1/2 rounded bg-fg"
          style={{ left: `${frac * 100}%` }}
        />
      </div>
      {narrow ? (
        <div aria-hidden="true" data-testid="hl-edges" className="relative h-5 text-xs text-fg-muted">
          {EDGES.map((e) => (
            <span key={e} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${(e / BAR_MAX) * 100}%` }}>
              {e}%
            </span>
          ))}
        </div>
      ) : (
        <div aria-hidden="true" data-testid="hl-names" className="relative h-5 text-xs text-fg-muted">
          {BANDS.map((b) => (
            <span
              key={b.status}
              className="absolute text-center whitespace-nowrap"
              style={{ left: `${(((b.from + b.to) / 2) / BAR_MAX) * 100}%`, transform: 'translateX(-50%)' }}
            >
              {STATUS_INFO[b.status].label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
