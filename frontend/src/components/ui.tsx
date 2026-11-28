/* Shared card-grid primitives per docs/v.0.1/design-system.md's "Layout
   patterns" — kept here so every page builds its stat rows / detail cards /
   row lists out of the same handful of pieces instead of re-deriving the
   styling per page. */

import type { ReactNode } from 'react'

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-card border border-border-card bg-bg-card p-5 ${className}`}>{children}</div>
  )
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-text-muted">{children}</div>
  )
}

export function StatCard({
  label,
  value,
  unit,
  comparison,
}: {
  label: string
  value: ReactNode
  unit?: string
  comparison?: string
}) {
  return (
    <Card>
      <SectionLabel>{label}</SectionLabel>
      <div className="font-mono text-2xl font-semibold text-text-primary">
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-text-muted">{unit}</span>}
      </div>
      {comparison && <div className="mt-1 text-xs text-text-muted">{comparison}</div>}
    </Card>
  )
}

type DotStatus = 'green' | 'amber' | 'red' | 'muted'

const DOT_COLORS: Record<DotStatus, string> = {
  green: 'bg-status-green',
  amber: 'bg-status-amber',
  red: 'bg-status-red',
  muted: 'bg-text-muted',
}

export function StatusDot({ status }: { status: DotStatus }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${DOT_COLORS[status]}`} />
}

const BADGE_CLASSES: Record<DotStatus, string> = {
  green: 'text-status-green bg-status-green-bg',
  amber: 'text-status-amber bg-status-amber-bg',
  red: 'text-status-red bg-status-red-bg',
  muted: 'text-text-muted bg-white/5',
}

export function StatusBadge({ status, children }: { status: DotStatus; children: ReactNode }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES[status]}`}>{children}</span>
  )
}

export function MetricRow({
  label,
  status,
  value,
  badge,
  badgeStatus = 'muted',
}: {
  label: string
  status: DotStatus
  value: ReactNode
  badge?: ReactNode
  badgeStatus?: DotStatus
}) {
  return (
    <div className="flex items-center justify-between border-b border-border-card py-2 text-sm last:border-0">
      <span className="flex items-center gap-2 text-text-secondary">
        <StatusDot status={status} />
        {label}
      </span>
      <span className="flex items-center gap-2">
        <span className="font-mono text-text-primary">{value}</span>
        {badge && <StatusBadge status={badgeStatus}>{badge}</StatusBadge>}
      </span>
    </div>
  )
}

/** Circular "percent of goal" ring (recovery/sleep/strain previews, goal
    progress) per the design system's ring-vs-bar rule. */
export function ProgressRing({
  progress,
  size = 72,
  stroke = 8,
  color = 'var(--color-accent)',
  label,
}: {
  progress: number
  size?: number
  stroke?: number
  color?: string
  label?: ReactNode
}) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(1, progress))
  const offset = circumference * (1 - clamped)

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} stroke="var(--color-border-card)" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      {label && <div className="absolute inset-0 flex items-center justify-center font-mono text-sm text-text-primary">{label}</div>}
    </div>
  )
}

/** Thin linear fill for simple trend progress (not goal-relative). */
export function ProgressBar({ progress, color = 'var(--color-accent)' }: { progress: number; color?: string }) {
  const clamped = Math.max(0, Math.min(1, progress))
  return (
    <div className="h-2 w-full rounded-full bg-border-card">
      <div className="h-2 rounded-full" style={{ width: `${clamped * 100}%`, backgroundColor: color }} />
    </div>
  )
}
