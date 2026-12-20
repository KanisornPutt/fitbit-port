/* A small ring that fills to your usual week (100%); above 100% a second, darker lap runs on top of the first.
   Decorative: the % and the status are always written next to it. */

import type { HeartLoadStatus } from '../../lib/api'
import type { CSSProperties } from 'react'
import { useInnerMotion } from '../../lib/motion'
import { STATUS_INFO } from './heartLoadModel'

/** The two laps as 0–1 fractions: the first lap fills to 100%, the second to 200% (over that it stays full). */
export function ringLaps(pct: number | null): { lap1: number; lap2: number } {
  const p = Math.max(0, pct ?? 0)
  return { lap1: Math.min(p, 100) / 100, lap2: Math.min(Math.max(p - 100, 0), 100) / 100 }
}

export function HeartRing({ pct, status, size = 56, stroke = 8, color: fixed, children }: { pct: number | null; status: HeartLoadStatus | null; size?: number; stroke?: number; color?: string; children?: React.ReactNode }) {
  const r = size / 2 - stroke / 2
  const c = 2 * Math.PI * r
  const { lap1, lap2 } = ringLaps(pct)
  const color = fixed ?? (status ? STATUS_INFO[status].fill : 'var(--st-under)')
  const inner = useInnerMotion()
  const lap = (f: number, stroke_: string, testId: string) => (
    <circle
      data-testid={testId}
      data-fraction={f.toFixed(3)}
      cx={size / 2}
      cy={size / 2}
      r={r}
      fill="none"
      stroke={stroke_}
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeDasharray={c}
      strokeDashoffset={c * (1 - f)}
      transform={`rotate(-90 ${size / 2} ${size / 2})`}
      {...(inner.animate
        ? { className: 'fp-ring', style: { '--fp-ring-from': `${c}`, '--fp-delay': `${inner.delay}ms` } as CSSProperties }
        : {})}
    />
  )
  const svg = (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
      {lap1 > 0 && lap(lap1, color, 'hl-lap1')}
      {lap2 > 0 && lap(lap2, `color-mix(in srgb, ${color} 60%, var(--fg))`, 'hl-lap2')}
    </svg>
  )
  if (!children) return svg
  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {svg}
      <span className="absolute inset-0 grid place-items-center">{children}</span>
    </div>
  )
}
