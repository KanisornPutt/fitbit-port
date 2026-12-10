/* A small "i" button with a tooltip in the app's card style (same look as
   WhyDisabled's). Opens on hover and on keyboard focus; the text is linked
   with aria-describedby so screen readers get it too. Closed tooltips are
   display:none, not just transparent, so they never widen the page on phones.
   The text always wraps (white-space: normal), even inside a nowrap row. */

import { useId, useRef, type ReactNode } from 'react'

const EDGE = 8 // px kept clear of the screen edge
const CARD_PAD = 4 // px kept clear of the card's border

export function InfoTip({ label, children, align = 'start' }: { label: string; children: ReactNode; align?: 'start' | 'end' }) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  // When it opens, keep the tooltip inside its card and on screen. The card is
  // the nearest ancestor marked [data-card], a <section>/<article>, or carrying
  // the app's card class (rounded-card); with none, only the screen limits it.
  // If the tooltip would cross the card's right edge it lines up with the
  // icon's right edge instead (and the other way round at the left edge); any
  // remainder is nudged with a transform. Measured right away: hover/focus
  // already show it (getBoundingClientRect forces layout), and rAF can be
  // paused in background tabs.
  const place = (retry = true) => {
    const el = tip.current
    if (!el) return
    el.style.transform = ''
    el.style.left = ''
    el.style.right = ''
    let r = el.getBoundingClientRect()
    if (r.width === 0) {
      // Not shown yet (e.g. focus arrived before :focus-within applied): try once more next tick.
      if (retry) setTimeout(() => place(false), 0)
      return
    }
    const vw = document.documentElement.clientWidth
    const card = el.closest('[data-card], section, article, .rounded-card')?.getBoundingClientRect()
    const min = Math.max(EDGE, card ? card.left + CARD_PAD : EDGE)
    const max = Math.min(vw - EDGE, card ? card.right - CARD_PAD : vw - EDGE)
    if (align === 'start' && r.right > max) {
      el.style.left = 'auto'
      el.style.right = '0'
      r = el.getBoundingClientRect()
      if (r.left < min) {
        // Too wide for either alignment: go back to the icon's left edge.
        el.style.left = ''
        el.style.right = ''
        r = el.getBoundingClientRect()
      }
    } else if (align === 'end' && r.left < min) {
      el.style.left = '0'
      el.style.right = 'auto'
      r = el.getBoundingClientRect()
      if (r.right > max) {
        el.style.left = ''
        el.style.right = ''
        r = el.getBoundingClientRect()
      }
    }
    const shift = r.left < min ? min - r.left : r.right > max ? max - r.right : 0
    if (shift) el.style.transform = `translateX(${Math.round(shift)}px)`
  }
  return (
    <span className="group relative inline-flex align-middle" onPointerEnter={() => place()} onFocus={() => place()}>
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
        className={`pointer-events-none absolute bottom-full z-20 mb-2 hidden w-max max-w-[min(18rem,calc(100vw-3rem))] rounded-[10px] border border-border bg-surface px-3 py-2 text-left text-sm font-medium whitespace-normal break-words text-fg shadow-lg group-hover:block group-focus-within:block ${align === 'end' ? 'right-0' : 'left-0'}`}
      >
        {children}
      </span>
    </span>
  )
}
