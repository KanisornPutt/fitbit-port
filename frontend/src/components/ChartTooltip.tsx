/* One hover tooltip for the hand-drawn SVG charts, looking like the Recharts
   tooltip (lib/chart.ts TOOLTIP_STYLE): a muted bold title (the date or time)
   and "name : value" rows, one per series.

   useChartTip(items) wires a chart up:
     const [tipRef, tip] = useChartTip(items)  // items[i] = { anchor, content }
     <div ref={tipRef} className="relative">  // the tooltip is placed inside this
       <svg role="group">… <rect {...tip.bind(i)} fill="transparent" /> …</svg>
       {tip.node}
     </div>
   Hover, keyboard focus and a tap all show it; the pointer leaving, blur,
   Escape, or a tap anywhere outside this chart's targets hide it (design
   decision D9). The targets use a roving tabindex: one Tab stop per chart, then
   the arrow keys (Home/End too) move between points, so a 28-night chart
   doesn't add 28 Tab stops. */

import { type CSSProperties, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { TOOLTIP_STYLE } from '../lib/chart'

export type TipContent = {
  /** The date or time, e.g. "Tue, Dec 9". */
  title: string
  /** One row per series: `{ label: 'Deep', value: '1h 20m' }`; without a label the value stands alone. */
  rows: { label?: string; value: string }[]
}

/** Where the thing being described sits, in the tooltip container's pixels. */
export type TipAnchor = {
  x: number
  top: number
  bottom: number
  halfW: number
  /** With no room above, drop below `bottom` instead of beside (for marks that are wide and short, like a row). */
  flipBelow?: boolean
  /** Centre the tooltip on the container instead of using `x` (a mark that fills the container's width). */
  centered?: boolean
}

export const tipText = (c: TipContent) => `${c.title}: ${c.rows.map((r) => (r.label ? `${r.label} ${r.value}` : r.value)).join(', ')}`

const GAP = 8

export function ChartTooltip({ anchor, content, style }: { anchor: TipAnchor; content: TipContent; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null)
  // Placed after layout, once its own size is known: above the point, else beside it,
  // and always inside the container so it never runs off the screen.
  useLayoutEffect(() => {
    const el = ref.current
    const box = el?.parentElement
    if (!el || !box) return
    const cw = box.clientWidth
    const ch = box.clientHeight
    const tw = el.offsetWidth
    const th = el.offsetHeight
    const clampX = (v: number) => Math.max(0, Math.min(v, Math.max(0, cw - tw)))
    const ax = anchor.centered ? cw / 2 : anchor.x
    let left = clampX(ax - tw / 2)
    let top = anchor.top - th - GAP
    if (top < 0 && anchor.flipBelow && anchor.bottom + GAP + th <= ch) {
      top = anchor.bottom + GAP
    } else if (top < 0) {
      // No room above: to the right of the bar/point, or to its left.
      const right = ax + anchor.halfW + GAP
      left = right + tw <= cw ? right : Math.max(0, ax - anchor.halfW - GAP - tw)
      top = Math.max(0, Math.min(anchor.top, Math.max(0, ch - th)))
    }
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    // A container narrower than the tooltip (a short bar) must not push it off the screen.
    const r = el.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    if (vw > 0 && r.width > 0) {
      if (r.right > vw - 4) el.style.left = `${left - (r.right - (vw - 4))}px`
      else if (r.left < 4) el.style.left = `${left + (4 - r.left)}px`
    }
  })
  return (
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none absolute z-10 whitespace-nowrap"
      style={{ ...TOOLTIP_STYLE, padding: 10, left: 0, top: 0, ...style }}
    >
      <p className="m-0 font-semibold text-fg-muted">{content.title}</p>
      <ul className="m-0 list-none p-0">
        {content.rows.map((r, i) => (
          <li key={i} className="pt-1">
            {r.label ? `${r.label} : ${r.value}` : r.value}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function useChartTip(items: { anchor: TipAnchor; content: TipContent }[]) {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const [rover, setRover] = useState(0)
  const open = active !== null

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (!t?.closest?.('[data-tip-item]') || t.closest('[data-tip-item]')?.getAttribute('data-tip-owner') !== id) setActive(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActive(null)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, id])

  const targets = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-tip-item]') ?? []).filter((el) => el.getAttribute('data-tip-owner') === id)

  const bind = (i: number) => ({
    role: 'img' as const,
    tabIndex: i === Math.min(rover, items.length - 1) ? 0 : -1,
    'aria-label': items[i] ? tipText(items[i].content) : undefined,
    'data-tip-item': '',
    'data-tip-owner': id,
    onMouseEnter: () => setActive(i),
    onMouseLeave: () => setActive((cur) => (cur === i ? null : cur)),
    onFocus: () => {
      setActive(i)
      setRover(i)
    },
    onBlur: () => setActive((cur) => (cur === i ? null : cur)),
    onClick: () => setActive(i),
    onKeyDown: (e: React.KeyboardEvent) => {
      const list = targets()
      const at = list.findIndex((el) => el === e.currentTarget)
      const to =
        e.key === 'ArrowRight' || e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null
      if (to === null) return
      e.preventDefault()
      list[Math.max(0, Math.min(list.length - 1, to))]?.focus()
    },
  })

  const current = active !== null ? items[active] : undefined
  const node: ReactNode = current ? <ChartTooltip anchor={current.anchor} content={current.content} /> : null
  return [ref, { bind, active, node }] as const
}

/** Anchor for a vertical bar or a point, from its centre x, top y and bottom y. */
export const barAnchor = (x: number, top: number, bottom: number, width: number): TipAnchor => ({ x, top, bottom, halfW: width / 2 })
