/* Metric icons for goal chips and cards (24×24 line icons in the same style
   as components/icons.tsx). Decorative: always paired with the metric name. */

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export type GoalIconName = 'steps' | 'zone' | 'flame' | 'heart' | 'wave' | 'target' | 'plus' | 'moon' | 'sun' | 'chevron-up' | 'chevron-down'

const BODY: Record<GoalIconName, React.ReactElement> = {
  steps: (
    <g {...STROKE}>
      <path d="M7 3.5c1.9 0 3 1.9 3 4.6 0 2.1-.8 3.9-1 5.4H5.3C5 12 4 10.3 4 8.1 4 5.4 5.2 3.5 7 3.5z" />
      <path d="M5.4 16.3h3.5v1.4a1.8 1.8 0 0 1-3.5 0z" />
      <path d="M17 7.5c1.8 0 3 1.9 3 4.6 0 2.2-1 3.9-1.3 5.4H15c-.2-1.5-1-3.3-1-5.4 0-2.7 1.1-4.6 3-4.6z" />
      <path d="M15.1 20.3h3.5v.2a1.8 1.8 0 0 1-3.5 0z" />
    </g>
  ),
  zone: (
    <g {...STROKE}>
      <path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z" />
    </g>
  ),
  flame: (
    <g {...STROKE}>
      <path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-8.3.6 1.6 1.4 2.6 2.4 3.2.3-2.7 1.5-5 3.6-6.7.2 3 3.4 5.4 3.4 9.9 0 4.6-2.7 8.1-6.5 8.1z" />
    </g>
  ),
  moon: (
    <g {...STROKE}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </g>
  ),
  sun: (
    <g {...STROKE}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
    </g>
  ),
  heart: (
    <g {...STROKE}>
      <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />
    </g>
  ),
  wave: (
    <g {...STROKE}>
      <path d="M2.5 12h3l2-4.5 3.2 9 3.1-11 2.7 8.5 1.5-2H21.5" />
    </g>
  ),
  target: (
    <g fill="none" stroke="currentColor" strokeWidth={1.8}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </g>
  ),
  'chevron-up': <path {...STROKE} d="M6 15l6-6 6 6" />,
  'chevron-down': <path {...STROKE} d="M6 9l6 6 6-6" />,
  plus: <path {...STROKE} d="M12 5v14M5 12h14" />,
}

export function GoalIcon({ name, size = 20, className }: { name: GoalIconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={`shrink-0 ${className ?? ''}`}>
      {BODY[name]}
    </svg>
  )
}
