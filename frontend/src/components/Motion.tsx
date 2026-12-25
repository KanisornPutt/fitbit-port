/* Motion building blocks (Release 0.10). Timings and rules: lib/motion.ts. */

import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import {
  CardMotionContext,
  PageMotionContext,
  createPageMotion,
  entranceProps,
  hasSeenPage,
  markPageSeen,
  prefersReducedMotion,
  useCardMotion,
  useCountUp,
} from '../lib/motion'

/** Wraps one page (route). Its cards play their entrance on the first view in this app load only. */
export function MotionPage({ id, children }: { id: string; children: ReactNode }) {
  const [page] = useState(() => createPageMotion(!hasSeenPage(id), prefersReducedMotion()))
  useEffect(() => markPageSeen(id), [id])
  return <PageMotionContext.Provider value={page}>{children}</PageMotionContext.Provider>
}

/** A card-like element that takes part in the page entrance, for wrappers that aren't <Card>.
    Render-prop form: gets the class/style to put on its own root element. */
export function Entrance({
  children,
}: {
  children: (p: { className?: string; style?: CSSProperties }) => ReactNode
}) {
  const m = useCardMotion()
  return <CardMotionContext.Provider value={m}>{children(entranceProps(m))}</CardMotionContext.Provider>
}

/** A headline number that counts up from 0 on the page's first view, and from the old value
    to the new one when it changes later (e.g. after a sync). Screen readers get the final
    value only; while counting, the moving digits are aria-hidden and the final value holds
    the width. */
export function CountUp({ value, format, className }: { value: number; format: (v: number) => string; className?: string }) {
  const shown = useCountUp(value)
  if (shown === value) return <span className={className}>{format(value)}</span>
  // While counting, the final value holds the width (transparent, but still what screen
  // readers get), so "0" growing into "1,307" never pushes the text after it.
  return (
    <span className={`inline-grid ${className ?? ''}`}>
      <span className="opacity-0 [grid-area:1/1]">{format(value)}</span>
      <span aria-hidden="true" className="[grid-area:1/1]">
        {format(shown)}
      </span>
    </span>
  )
}

/** RM-07a: when `k` changes (e.g. the selected calendar day), the content is replaced with a
    150 ms fade instead of an instant swap. No fade on first render. Note: children remount
    on each change of `k`. */
export function Crossfade({ k, children, className }: { k: string | number | null | undefined; children: ReactNode; className?: string }) {
  const [initial] = useState(k)
  const changed = k !== initial
  return (
    <div key={String(k)} className={[changed ? 'fp-fade' : '', className ?? ''].join(' ').trim() || undefined}>
      {children}
    </div>
  )
}

/** RM-07d, LS-05: a placeholder block that gently pulses (still with reduced motion), sized like the content it stands in for,
    so nothing jumps when data lands. Pair with a visually hidden "Loading …" status line. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden="true" className={`fp-breathe rounded-[10px] bg-skeleton ${className ?? ''}`} style={style} />
}
