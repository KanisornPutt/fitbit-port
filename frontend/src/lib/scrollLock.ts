/* Lock the document's own scrolling (phone rubber-band and drag included) while a
   full-screen surface is shown: the Coach page, or the coach sheet over another page.
   Counted, so two users at once don't unlock each other. The page keeps its scroll position. */

import { useEffect } from 'react'

let holders = 0

export function useScrollLock(on: boolean, fullHeight = false): void {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    holders += 1
    root.classList.add('fp-scroll-locked')
    if (fullHeight) root.classList.add('fp-lock-scroll')
    return () => {
      holders -= 1
      if (fullHeight) root.classList.remove('fp-lock-scroll')
      if (holders === 0) root.classList.remove('fp-scroll-locked')
    }
  }, [on, fullHeight])
}
