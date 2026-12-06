/* Sleep stage timeline (hypnogram), "Stepped" style: four rows (Awake, REM,
   Light, Deep), a block per segment in its row, and a thin line stepping
   between rows through the night. One component for the Today card and the
   selected-night panel. Colours come only from CSS variables. */

import { useState } from 'react'
import type { SleepSegment } from '../../lib/api'
import { formatClock } from '../../lib/dates'
import { useElementWidth } from './useElementWidth'
import { TIMELINE_ROWS, type PlacedSegment, hourLabel, hourTicks, placeSegments, rowIndex, segmentLabel, timelineSummary } from './timeline'

const HEIGHT = 168
const PAD_L = 52
const PAD_R = 10
const TOP = 6
const AXIS = 22
const FALLBACK_WIDTH = 520

export function SleepTimeline({ segments, className }: { segments: SleepSegment[]; className?: string }) {
  const [ref, measured] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)

  if (!segments.length) {
    return <p className={`m-0 text-sm text-fg-muted ${className ?? ''}`}>No stage data for this night.</p>
  }

  const W = measured > 0 ? measured : FALLBACK_WIDTH
  const placed = placeSegments(segments, segments[0].start)
  const x0 = placed[0].a
  const x1 = placed[placed.length - 1].b
  const plotW = W - PAD_L - PAD_R
  const plotH = HEIGHT - TOP - AXIS
  const rh = plotH / TIMELINE_ROWS.length
  const bh = rh - 10
  const X = (v: number) => PAD_L + ((v - x0) / (x1 - x0)) * plotW
  const rowMid = (stage: string) => TOP + rh * rowIndex(stage) + rh / 2

  const step = placed.map((s, i) => `${i ? 'L' : 'M'}${X(s.a)},${rowMid(s.stage)}L${X(s.b)},${rowMid(s.stage)}`).join('')
  const summary = timelineSummary(segments)
  const tip = active === null ? null : placed[active]
  const tipX = tip ? Math.min(Math.max(X((tip.a + tip.b) / 2), 90), W - 90) : 0
  const tipY = tip ? TOP + rh * rowIndex(tip.stage) + (rh - bh) / 2 : 0

  return (
    <figure ref={ref} className={`relative m-0 ${className ?? ''}`}>
      <svg
        viewBox={`0 0 ${W} ${HEIGHT}`}
        width={W}
        height={HEIGHT}
        role="group"
        aria-label={`Sleep stages from ${formatClock(segments[0].start)} to ${formatClock(segments[segments.length - 1].end)}`}
        className="block max-w-full"
      >
        {TIMELINE_ROWS.map((r, i) => (
          <g key={r.key} aria-hidden="true">
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={TOP + rh * i + rh / 2}
              y2={TOP + rh * i + rh / 2}
              style={{ stroke: 'var(--border)' }}
              strokeDasharray="2 4"
            />
            <text x={PAD_L - 8} y={TOP + rh * i + rh / 2 + 4} fontSize="12" textAnchor="end" style={{ fill: 'var(--fg-muted)' }}>
              {r.label}
            </text>
          </g>
        ))}
        <path d={step} fill="none" strokeWidth="1" opacity=".55" style={{ stroke: 'var(--fg-muted)' }} aria-hidden="true" />
        {placed.map((s, i) => (
          <SegmentBlock
            key={i}
            s={s}
            x={X(s.a)}
            y={TOP + rh * rowIndex(s.stage) + (rh - bh) / 2}
            w={Math.max(1.5, X(s.b) - X(s.a))}
            h={bh}
            onActive={(on) => setActive((cur) => (on ? i : cur === i ? null : cur))}
          />
        ))}
        <g aria-hidden="true">
          {hourTicks(x0, x1, plotW).map((t) => (
            <text key={t} x={X(t)} y={HEIGHT - 5} fontSize="12" textAnchor="middle" style={{ fill: 'var(--fg-muted)' }}>
              {hourLabel(t)}
            </text>
          ))}
        </g>
      </svg>
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 rounded-md border border-border bg-surface px-2 py-1 text-sm whitespace-nowrap text-fg shadow-card"
          style={{ left: tipX, top: tipY, transform: 'translate(-50%, calc(-100% - 4px))' }}
        >
          {segmentLabel(tip)}
        </div>
      )}
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  )
}

function SegmentBlock({
  s,
  x,
  y,
  w,
  h,
  onActive,
}: {
  s: PlacedSegment
  x: number
  y: number
  w: number
  h: number
  onActive: (on: boolean) => void
}) {
  const color = TIMELINE_ROWS[rowIndex(s.stage)].color
  return (
    <rect
      data-stage={s.stage}
      role="img"
      tabIndex={0}
      aria-label={segmentLabel(s)}
      x={x}
      y={y}
      width={w}
      height={h}
      rx="3"
      style={{ fill: color }}
      className="outline-offset-1 focus-visible:outline-2 focus-visible:outline-ink-text"
      onMouseEnter={() => onActive(true)}
      onMouseLeave={() => onActive(false)}
      onFocus={() => onActive(true)}
      onBlur={() => onActive(false)}
    />
  )
}
