/* Where each history entry was scrolled to, so Back (or Forward) lands where you were,
   e.g. Today -> Ask -> Coach -> Back returns to the card you asked about. A new page
   (a link or tab tap) still opens at the top, unless the link names a card (#id): then it
   opens at that card once the page has drawn it. */

import { useEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'

const positions = new Map<string, number>()
const RESTORE_MS = 2000
const SETTLE_MS = 400

/** Call once in the Shell. `page` changes when you move to another page. */
export function usePageScroll(page: unknown): void {
  const location = useLocation()
  const navType = useNavigationType()
  const keyRef = useRef(location.key)

  // Remember the position for the entry on screen. Ignored while the document is locked
  // (Coach page), since its scroll offset is then 0 by design.
  useEffect(() => {
    keyRef.current = location.key
  }, [location.key])
  useEffect(() => {
    const on = () => {
      if (document.documentElement.classList.contains('fp-scroll-locked')) return
      positions.set(keyRef.current, window.scrollY)
    }
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])

  useEffect(() => {
    keyRef.current = location.key
    const target = navType === 'POP' ? positions.get(location.key) : undefined
    const hash = navType !== 'POP' && location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null
    if (!target && !hash) {
      window.scrollTo?.(0, 0)
      return
    }
    // The page may still be filling in: keep trying until it is tall enough, or you scroll.
    const start = performance.now()
    let frame = 0
    let stopped = false
    let settledAt = start
    const stop = () => {
      stopped = true
    }
    const step = () => {
      if (stopped) return
      if (hash) {
        // Wait for the card to appear (the page shows it once its data is in), then keep it at the top
        // while the page above it fills in (placeholders give way to cards), until it holds still.
        const el = document.getElementById(hash)
        if (el) {
          const top = el.getBoundingClientRect().top
          if (Math.abs(top) > 2) {
            el.scrollIntoView?.({ block: 'start' })
            settledAt = performance.now()
          } else if (performance.now() - settledAt > SETTLE_MS) return
        }
        if (performance.now() - start > RESTORE_MS) return
        frame = requestAnimationFrame(step)
        return
      }
      if (target === undefined) return
      window.scrollTo(0, target)
      if (Math.abs(window.scrollY - target) < 2 || performance.now() - start > RESTORE_MS) return
      frame = requestAnimationFrame(step)
    }
    window.addEventListener('wheel', stop, { passive: true })
    window.addEventListener('touchstart', stop, { passive: true })
    if (hash) window.scrollTo?.(0, 0)
    step()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchstart', stop)
    }
    // Only a change of page scrolls; a new ?day= on the same page keeps your place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])
}
