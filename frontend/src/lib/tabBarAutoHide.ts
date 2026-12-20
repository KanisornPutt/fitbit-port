/* Phone tab bar: hides while you scroll down, comes back when you scroll up (any page,
   including the Coach conversation, which scrolls inside its own box).

   It follows what actually scrolls (the page or any box in it), including the glide after
   a flick. Rules:
   - About 30 px of scrolling one way hides (down) or shows (up) the bar.
   - Near the top of what you're scrolling, the bar always shows.
   - Only scrolling you do counts: while a finger is down, during the glide after it lifts,
     or right after a wheel turn. Scrolling the app does on its own (the chat following a
     reply, Back restoring your place) doesn't move the bar.
   - For a moment after the bar moves, scroll changes are ignored: on Coach the
     conversation grows or shrinks into the bar's space, which shifts its scroll offset.
   - Sideways scrolling, text boxes, the bar itself and pop-ups don't count.
   - A touch where nothing can scroll (an empty chat, a short page) brings a hidden bar
     back, so it can never get stuck out of reach.
   While hidden, html[data-tabbar-hidden] sets --tabbar-h to 0 (index.css). */

import { useEffect, useRef, useState } from 'react'

const STEP = 30 // px of scrolling one way before the bar reacts
const NEAR_TOP = 40 // px from the top where the bar always shows
const SETTLE_MS = 300 // ignore scroll changes this long after the bar moves (its slide is 200 ms)
const GLIDE_MS = 1200 // how long after a finger lifts the glide still counts
const WHEEL_MS = 300

/** Whether anything under this point (a box or the page) can scroll vertically. */
function canScroll(el: EventTarget | null): boolean {
  for (let n = el instanceof Element ? el : null; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return true
  }
  const root = document.scrollingElement ?? document.documentElement
  return root.scrollHeight > root.clientHeight + 1
}

function ignored(el: Element): boolean {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || !!el.closest('nav[aria-label="Main"], [role="dialog"]')
}

export function useTabBarAutoHide(enabled: boolean, resetKey: unknown): boolean {
  // Hidden only for the page it was hidden on: a new page shows the bar again, and so
  // does anything that turns this off (the More menu).
  const [state, setState] = useState<{ hidden: boolean; key: unknown }>({ hidden: false, key: resetKey })
  const hidden = enabled && state.key === resetKey && state.hidden

  const keyRef = useRef(resetKey)
  const hiddenRef = useRef(hidden)
  useEffect(() => {
    keyRef.current = resetKey
    hiddenRef.current = hidden
  }, [resetKey, hidden])

  useEffect(() => {
    document.documentElement.toggleAttribute('data-tabbar-hidden', hidden)
    return () => document.documentElement.removeAttribute('data-tabbar-hidden')
  }, [hidden])

  useEffect(() => {
    if (!enabled) return
    const last = new WeakMap<Element, number>()
    let travel = 0 // scrolled one way so far (+ down, - up)
    let fingerDown = false
    let activeUntil = 0 // user scrolling counts until this time
    let settleUntil = 0

    const set = (hide: boolean) => {
      travel = 0
      if (hide === hiddenRef.current) return
      hiddenRef.current = hide
      settleUntil = performance.now() + SETTLE_MS
      setState({ hidden: hide, key: keyRef.current })
    }

    const onScroll = (e: Event) => {
      const el = e.target === document ? (document.scrollingElement ?? document.documentElement) : e.target
      if (!(el instanceof Element) || ignored(el)) return
      const top = el.scrollTop
      const prev = last.get(el)
      last.set(el, top)
      if (prev === undefined || top === prev) return // first sight, or sideways scrolling
      const now = performance.now()
      if (now < settleUntil || !(fingerDown || now < activeUntil)) {
        travel = 0
        return
      }
      if (top < NEAR_TOP) return set(false)
      const d = top - prev
      travel = Math.sign(d) === Math.sign(travel) ? travel + d : d
      if (travel >= STEP) set(true)
      else if (travel <= -STEP) set(false)
    }
    const onTouchStart = (e: TouchEvent) => {
      fingerDown = true
      if (hiddenRef.current && !canScroll(e.target)) set(false)
    }
    const onTouchEnd = () => {
      fingerDown = false
      activeUntil = performance.now() + GLIDE_MS
    }
    const onWheel = () => {
      activeUntil = performance.now() + WHEEL_MS
    }

    // Capture: scroll events don't bubble, so this sees every scrolling box as well as the page.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchEnd, { passive: true })
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
      window.removeEventListener('wheel', onWheel)
    }
  }, [enabled])

  return hidden
}
