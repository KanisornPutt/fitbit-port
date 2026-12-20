/* Phone tab bar: hides while you scroll down, comes back when you scroll up (any page,
   including the Coach conversation, which scrolls inside its own box).

   The direction comes from your finger (touch) or the wheel, not from scroll events: the
   Coach page grows when the bar hides, and the size change itself moves the scroll offset,
   which would flip the bar back and forth. A drag only counts where something can actually
   scroll that way. While hidden, html[data-tabbar-hidden] sets --tabbar-h to 0 (index.css). */

import { useEffect, useRef, useState } from 'react'

const STEP = 16 // px of finger travel before the bar reacts

/** The nearest box (or the page) that can scroll vertically, from the touched element up. */
function scroller(el: EventTarget | null): Element | null {
  for (let n = el instanceof Element ? el : null; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n
  }
  const root = document.scrollingElement ?? document.documentElement
  return root.scrollHeight > window.innerHeight + 1 ? root : null
}

/** Ignored: drags that start on the bar itself or in a dialog / menu. */
function ignored(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('nav[aria-label="Main"], [role="dialog"]')
}

export function useTabBarAutoHide(enabled: boolean, resetKey: unknown): boolean {
  // Hidden only for the page it was hidden on: a new page shows the bar again, and so
  // does anything that turns this off (the More menu).
  const [state, setState] = useState<{ hidden: boolean; key: unknown }>({ hidden: false, key: resetKey })
  const hidden = enabled && state.key === resetKey && state.hidden

  const keyRef = useRef(resetKey)
  useEffect(() => {
    keyRef.current = resetKey
  }, [resetKey])

  useEffect(() => {
    document.documentElement.toggleAttribute('data-tabbar-hidden', hidden)
    return () => document.documentElement.removeAttribute('data-tabbar-hidden')
  }, [hidden])

  useEffect(() => {
    if (!enabled) return
    let y0: number | null = null
    let box: Element | null = null
    const decide = (down: boolean) => {
      if (!box) return
      // Scrolling up at the very top still shows it; scrolling down needs room to scroll.
      if (down && box.scrollTop + box.clientHeight >= box.scrollHeight - 1) return
      setState({ hidden: down, key: keyRef.current })
    }
    const onStart = (e: TouchEvent) => {
      if (ignored(e.target) || e.touches.length !== 1) {
        y0 = null
        return
      }
      y0 = e.touches[0].clientY
      box = scroller(e.target)
    }
    const onMove = (e: TouchEvent) => {
      if (y0 === null || !box) return
      const dy = y0 - e.touches[0].clientY // > 0: finger up, content scrolls down
      if (Math.abs(dy) < STEP) return
      decide(dy > 0)
      y0 = e.touches[0].clientY
    }
    const onWheel = (e: WheelEvent) => {
      if (ignored(e.target) || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return
      box = scroller(e.target)
      decide(e.deltaY > 0)
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('wheel', onWheel)
    }
  }, [enabled])

  return hidden
}
