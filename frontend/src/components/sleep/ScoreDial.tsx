/* The sleep score as a ring split into its five parts (direction A's dial).
   Each part has its own colour and an arc as long as the points it kept; the
   points it lost stay as track. Missing parts are rescaled out, so the arcs
   always share the whole circle. Decorative text lives inside; the figure has
   one spoken label. */

import type { SleepQuality } from '../../lib/api'
import { fadeInProps, useInnerMotion } from '../../lib/motion'
import { PART_META, dialLabel, dialSegments } from './quality'

export function ScoreDial({ quality, size = 150, stroke = 13, showOutOf = true }: { quality: SleepQuality; size?: number; stroke?: number; showOutOf?: boolean }) {
  const inner = useInnerMotion()
  const fade = fadeInProps(inner)
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const segs = dialSegments(quality)
  const cx = size / 2
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={dialLabel(quality)} className="shrink-0">
      <circle cx={cx} cy={cx} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
      <g className={fade.className} style={fade.style}>
        {segs.map((s) => {
          const meta = PART_META.find((m) => m.key === s.key)!
          const len = Math.max(0, s.kept * c - 2)
          return (
            <circle
              key={s.key}
              cx={cx}
              cy={cx}
              r={r}
              fill="none"
              stroke={meta.color}
              strokeWidth={stroke}
              strokeDasharray={`${len} ${c}`}
              strokeDashoffset={-s.start * c}
              transform={`rotate(-90 ${cx} ${cx})`}
            />
          )
        })}
      </g>
      <text x="50%" y="50%" textAnchor="middle" dy={showOutOf ? '.1em' : '.35em'} aria-hidden="true" style={{ font: `700 ${size * 0.28}px Figtree, sans-serif`, fill: 'var(--fg)' }}>
        {quality.score ?? '—'}
      </text>
      {showOutOf && (
        <text x="50%" y="50%" dy="1.7em" textAnchor="middle" aria-hidden="true" style={{ fontSize: Math.max(13, Math.round(size * 0.075)), fill: 'var(--fg-muted)' }}>
          of 100
        </text>
      )}
    </svg>
  )
}

/** A bare single-colour ring for the week view: just the score, coloured by band. */
export function MiniRing({ score, color, size = 54, stroke = 6 }: { score: number | null; color: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const cx = size / 2
  return (
    <svg width="100%" viewBox={`0 0 ${size} ${size}`} style={{ maxWidth: size, height: 'auto' }} aria-hidden="true">
      <circle cx={cx} cy={cx} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
      {score != null && (
        <circle
          cx={cx}
          cy={cx}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(c * Math.max(0, Math.min(100, score))) / 100} ${c}`}
          transform={`rotate(-90 ${cx} ${cx})`}
        />
      )}
      <text x="50%" y="50%" textAnchor="middle" dy=".35em" style={{ font: `700 ${size * 0.28}px Figtree, sans-serif`, fill: 'var(--fg)' }}>
        {score ?? '—'}
      </text>
    </svg>
  )
}
