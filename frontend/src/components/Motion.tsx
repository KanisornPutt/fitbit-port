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
    value only; while counting, the moving digits are aria-hidden. */
export function CountUp({ value, format, className }: { value: number; format: (v: number) => string; className?: string }) {
  const shown = useCountUp(value)
  if (shown === value) return <span className={className}>{format(value)}</span>
  return (
    <span className={className}>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
