/* A small "i" button with a tooltip in the app's card style (same look as
   WhyDisabled's). Opens on hover and on keyboard focus; the text is linked
   with aria-describedby so screen readers get it too. Closed tooltips are
   display:none, not just transparent, so they never widen the page on phones. */

import { useId, useRef, type ReactNode } from 'react'

const EDGE = 8 // px kept clear of the screen edge

export function InfoTip({ label, children, align = 'start' }: { label: string; children: ReactNode; align?: 'start' | 'end' }) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  // When it opens, nudge the tooltip sideways so it stays on screen (phones).
  // Measured right away: hover/focus already show it (getBoundingClientRect
  // forces layout), and rAF can be paused in background tabs.
  const place = () => {
    const el = tip.current
    if (!el) return
    el.style.transform = ''
    const r = el.getBoundingClientRect()
    if (r.width === 0) return
    const vw = document.documentElement.clientWidth
    const shift = r.left < EDGE ? EDGE - r.left : r.right > vw - EDGE ? vw - EDGE - r.right : 0
    if (shift) el.style.transform = `translateX(${Math.round(shift)}px)`
  }
  return (
    <span className="group relative inline-flex align-middle" onPointerEnter={place} onFocus={place}>
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        // 44px tap target (design-system minimum) around a 24px circle; the
        // negative margin keeps the visual footprint at 24px.
        className="-m-2.5 inline-flex h-11 w-11 cursor-help items-center justify-center rounded-full focus-visible:outline-2"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border text-xs font-bold text-fg-muted"
        >
          i
        </span>
      </button>
      <span
        ref={tip}
        id={id}
        role="tooltip"
        className={`pointer-events-none absolute bottom-full z-20 mb-2 hidden w-max max-w-[min(18rem,calc(100vw-3rem))] rounded-[10px] border border-border bg-surface px-3 py-2 text-left text-sm font-medium text-fg shadow-lg group-hover:block group-focus-within:block ${align === 'end' ? 'right-0' : 'left-0'}`}
      >
        {children}
      </span>
    </span>
  )
}
