/* The five mood faces: colour + face shape + label, never colour alone
   (R2-02). Ported from the approved mockup. */

import type { CSSProperties } from 'react'

export const MOOD_COLOR: Record<number, string> = {
  1: 'var(--attention-text)',
  2: 'var(--warn-text)',
  3: 'var(--fg-muted)',
  4: 'var(--c-sleep-text)',
  5: 'var(--main-text)',
}

const MOUTH: Record<number, React.ReactNode> = {
  1: (
    <>
      <path d="M15 35 Q24 27 33 35" />
      <path d="M13.5 15.5l6 2.5M34.5 15.5l-6 2.5" />
    </>
  ),
  2: <path d="M16 34 Q24 30 32 34" />,
  3: <path d="M16 32 H32" />,
  4: <path d="M15 29 Q24 37 33 29" />,
  5: <path d="M14 27 Q24 41 34 27 Z" fill="currentColor" />,
}

/** Face geometry for a 48x48 box (also used inside the chart's SVG). */
export function MoodFaceShape({ level, strokeWidth = 2.6 }: { level: number; strokeWidth?: number }) {
  const l = Math.min(5, Math.max(1, Math.round(level)))
  return (
    <g fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="24" cy="24" r="21" />
      {l === 5 ? (
        <path d="M14 21 Q17.5 16.5 21 21M27 21 Q30.5 16.5 34 21" />
      ) : (
        <>
          <circle cx="17.5" cy="21" r="1.6" fill="currentColor" />
          <circle cx="30.5" cy="21" r="1.6" fill="currentColor" />
        </>
      )}
      {MOUTH[l]}
    </g>
  )
}

/** Decorative face (the words always sit beside it). */
export function MoodFace({ level, size = 44, className, style }: { level: number; size?: number; className?: string; style?: CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className ?? ''}`}
      style={{ color: MOOD_COLOR[level], ...style }}
    >
      <MoodFaceShape level={level} />
    </svg>
  )
}
