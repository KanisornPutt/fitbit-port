/* Lock the document's own scrolling (phone rubber-band and drag included) while a
   full-screen surface is shown: the Coach page, or the coach sheet over another page.
   Counted, so two users at once don't unlock each other.

   iOS Safari ignores `overflow: hidden` once the keyboard is up: it scrolls the page to
   bring the focused box into view. So the body is also pinned with `position: fixed` at
   the current scroll offset, and the offset is restored on unlock (the page keeps its place). */

import { useEffect, useState } from 'react'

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

/** The part of the screen the user can actually see (above the on-screen keyboard), in px.
    null where the browser has no visualViewport. */
export function useVisualViewport(on: boolean): { height: number; top: number } | null {
  const read = () => {
    const vv = typeof window === 'undefined' ? undefined : window.visualViewport
    return vv ? { height: vv.height, top: vv.offsetTop } : null
  }
  const [box, setBox] = useState(read)
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    const update = () => {
      setBox({ height: vv.height, top: vv.offsetTop })
      // iOS may still nudge the window when the keyboard opens; put it back.
      if (window.scrollY !== 0 && document.body.style.position === 'fixed') window.scrollTo(0, 0)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [on])
  return box
}
