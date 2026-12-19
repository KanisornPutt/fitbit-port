/* Lock the document's own scrolling (phone rubber-band and drag included) while a
   full-screen surface is shown: the Coach page, or the coach sheet over another page.
   Counted, so two users at once don't unlock each other.

   iOS Safari ignores `overflow: hidden` once the keyboard is up: it scrolls the page to
   bring the focused box into view. So the body is also pinned with `position: fixed` at
   the current scroll offset, and the offset is restored on unlock (the page keeps its place). */

import { useEffect } from 'react'

let holders = 0
let savedY = 0

function lock() {
  holders += 1
  if (holders > 1) return
  savedY = window.scrollY
  const root = document.documentElement
  root.classList.add('fp-scroll-locked')
  const b = document.body.style
  b.position = 'fixed'
  b.top = `-${savedY}px`
  b.left = '0'
  b.right = '0'
}

function unlock() {
  holders -= 1
  if (holders > 0) return
  document.documentElement.classList.remove('fp-scroll-locked')
  const b = document.body.style
  b.position = ''
  b.top = ''
  b.left = ''
  b.right = ''
  window.scrollTo(0, savedY)
}

export function useScrollLock(on: boolean, fullHeight = false): void {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    lock()
    if (fullHeight) root.classList.add('fp-lock-scroll')
    return () => {
      if (fullHeight) root.classList.remove('fp-lock-scroll')
      unlock()
    }
  }, [on, fullHeight])
}
