import { useLayoutEffect, useRef, useState } from 'react'

/** Width of an element, tracked with ResizeObserver, for bespoke SVG charts
    that size their height from their width (aspect between 2:1 and 5:1). */
export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(Math.round(entry.contentRect.width))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

/** Chart height for a width: ~2.1:1 on phones, ~3.2:1 wide, 140–330px. */
export function chartHeightFor(width: number): number {
  if (width <= 0) return 0
  const wide = width / 3.2
  const narrow = Math.min(width / 2.1, 200)
  return Math.round(Math.min(330, Math.max(wide, narrow)))
}
