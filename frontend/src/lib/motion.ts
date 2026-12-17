/* Motion (Release 0.10, option C "Guided"). The one place for timings and the
   rules behind them: docs/requirements/requirements-motion.md.

   - Animate only opacity, transform and SVG stroke-dashoffset (no layout shift).
   - Everything runs once, on the first view of a page in this app load. Revisits,
     refetches and syncs render final content on the first frame.
   - When the OS asks for reduced motion nothing moves; values render final.
   - No animation library: CSS keyframes (index.css, `fp-*` classes) read the
     tokens below through CSS variables set by applyMotionTokens(). */

import { type CSSProperties, createContext, useContext, useEffect, useId, useRef, useState } from 'react'

export const ENTER_MS = 280
export const EXIT_MS = 210
export const STAGGER_MS = 70
export const RISE_PX = 8
export const FILL_MS = 300
export const BAR_STAGGER_MS = 30
export const FADE_MS = 150
/** The loop of a waiting state (skeleton lines, a dimmed old note); opacity only. */
export const BREATHE_MS = 1600
/** Settings modals and delete confirmations (RM-07e). */
export const MODAL_MS = 200
/** The outline on a card pinned with "Ask about this" (RM-07f). */
export const ASK_FLASH_MS = 600
export const EASE_OUT = 'cubic-bezier(.2,.7,.2,1)'
export const EASE_IN = 'ease-in'
/** Cards after this many enter together with the last staggered one. */
export const MAX_STAGGERED = 6
/** Cards that mount later than this after a page's first card render final. */
export const ENTRANCE_WINDOW_MS = 1500

/** Publish the tokens as CSS variables, so the keyframes in index.css use the same numbers. */
export function applyMotionTokens(root: HTMLElement = document.documentElement) {
  const vars: Record<string, string> = {
    '--fp-enter-ms': `${ENTER_MS}ms`,
    '--fp-exit-ms': `${EXIT_MS}ms`,
    '--fp-fill-ms': `${FILL_MS}ms`,
    '--fp-fade-ms': `${FADE_MS}ms`,
    '--fp-breathe-ms': `${BREATHE_MS}ms`,
    '--fp-modal-ms': `${MODAL_MS}ms`,
    '--fp-ask-flash-ms': `${ASK_FLASH_MS}ms`,
    '--fp-rise': `${RISE_PX}px`,
    '--fp-ease-out': EASE_OUT,
    '--fp-ease-in': EASE_IN,
  }
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
  if (forcedReducedMotion()) root.dataset.reducedMotion = ''
}

/** Testing aid, not a setting: localStorage `fp-reduced-motion` = "1" behaves like the OS
    asking for reduced motion (browsers used for checks can't always emulate it). */
const REDUCED_OVERRIDE_KEY = 'fp-reduced-motion'
function forcedReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem(REDUCED_OVERRIDE_KEY) === '1'
  } catch {
    return false
  }
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

export function prefersReducedMotion(): boolean {
  return forcedReducedMotion() || (typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_QUERY).matches)
}

/** True when the OS asks for reduced motion. The single check for CSS-driven and JS-driven motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)
  useEffect(() => {
    const mql = window.matchMedia?.(REDUCED_QUERY)
    if (!mql) return
    const onChange = () => setReduced(prefersReducedMotion())
    mql.addEventListener?.('change', onChange)
    return () => mql.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/* ---------- first view per page (D2: once per page per app load) ---------- */

const seenPages = new Set<string>()

export function hasSeenPage(id: string): boolean {
  return seenPages.has(id)
}
export function markPageSeen(id: string) {
  seenPages.add(id)
}
/** Tests only: forget every page, as after a reload. */
export function resetSeenPages() {
  seenPages.clear()
}

/* ---------- card entrance ---------- */

export type CardMotion = {
  /** Play the entrance (first view, inside the entrance window, motion allowed). */
  animate: boolean
  /** Entrance delay for this card, ms from now. */
  delay: number
  /** performance.now() time at which the card's inner motion (numbers, rings, bars) starts. */
  innerAt: number
}

export const STATIC_MOTION: CardMotion = { animate: false, delay: 0, innerAt: 0 }

export type PageMotion = { claim: (id: string) => CardMotion }

/** Entrance order for one page view: the first card to mount (the hero, in render
    order) enters at 0; the others start at 60% of the hero's duration, STAGGER_MS apart,
    capped at MAX_STAGGERED. Claims are idempotent per id (StrictMode renders twice). */
export function createPageMotion(first: boolean, reduced: boolean, clock: () => number = now): PageMotion {
  const claims = new Map<string, CardMotion>()
  let openedAt: number | null = null
  let animated = 0
  return {
    claim(id) {
      const hit = claims.get(id)
      if (hit) return hit
      let m = STATIC_MOTION
      if (first && !reduced) {
        const t = clock()
        if (openedAt === null) openedAt = t
        if (t - openedAt <= ENTRANCE_WINDOW_MS) {
          // Hero at 0; the rest from 60% of the hero's duration, STAGGER_MS apart.
          const k = Math.min(animated - 1, MAX_STAGGERED - 1)
          const base = animated === 0 ? 0 : Math.round(ENTER_MS * 0.6) + k * STAGGER_MS
          animated += 1
          const start = openedAt + base
          m = { animate: true, delay: Math.max(0, start - t), innerAt: start + ENTER_MS * 0.5 }
        }
      }
      claims.set(id, m)
      return m
    },
  }
}

export const PageMotionContext = createContext<PageMotion | null>(null)
export const CardMotionContext = createContext<CardMotion>(STATIC_MOTION)

/** Claim this card's place in the page entrance (once per mount). */
export function useCardMotion(): CardMotion {
  const page = useContext(PageMotionContext)
  const id = useId()
  const [m] = useState(() => (page ? page.claim(id) : STATIC_MOTION))
  return m
}

/** Class + style for an element that enters with the card motion `m`. */
export function entranceProps(m: CardMotion): { className?: string; style?: CSSProperties } {
  if (!m.animate) return {}
  return { className: 'fp-enter', style: { '--fp-delay': `${Math.round(m.delay)}ms` } as CSSProperties }
}

export type InnerMotion = { animate: boolean; delay: number }

/** For numbers, rings, bars and lines inside a card: whether to play, and the delay
    from now. Decided once at mount, so a later re-render never replays it. */
export function useInnerMotion(): InnerMotion {
  const card = useContext(CardMotionContext)
  const [m] = useState<InnerMotion>(() => {
    if (!card.animate) return { animate: false, delay: 0 }
    const d = card.innerAt - now()
    if (d < -ENTRANCE_WINDOW_MS) return { animate: false, delay: 0 }
    return { animate: true, delay: Math.max(0, Math.round(d)) }
  })
  return m
}

/** Class + style for a hand-drawn bar (`axis` 'y' grows up from the baseline, 'x' from the left),
    the i-th in its chart. Empty when the card isn't animating. */
export function growProps(
  inner: InnerMotion,
  i = 0,
  axis: 'x' | 'y' = 'y',
): { className?: string; style?: CSSProperties } {
  if (!inner.animate) return {}
  return {
    className: axis === 'y' ? 'fp-grow-y' : 'fp-grow-x',
    style: { '--fp-delay': `${inner.delay + i * BAR_STAGGER_MS}ms` } as CSSProperties,
  }
}

/** Props for an SVG path that draws itself left to right (pathLength-normalised). */
export function drawProps(inner: InnerMotion): { className?: string; style?: CSSProperties; pathLength?: number } {
  if (!inner.animate) return {}
  return { className: 'fp-draw', pathLength: 1, style: { '--fp-delay': `${inner.delay}ms` } as CSSProperties }
}

/** Props for something that fades in at the end of the inner motion (chart dots, labels). */
export function fadeInProps(inner: InnerMotion, extraDelay = 0): { className?: string; style?: CSSProperties } {
  if (!inner.animate) return {}
  return { className: 'fp-fade', style: { '--fp-delay': `${inner.delay + extraDelay}ms` } as CSSProperties }
}

/** Recharts props: animate only within a first-view card entrance (fixes the replay on
    every page switch); otherwise render finished. */
export function useRechartsMotion(): { isAnimationActive: boolean; animationDuration: number; animationBegin: number } {
  const inner = useInnerMotion()
  return { isAnimationActive: inner.animate, animationDuration: FILL_MS, animationBegin: inner.animate ? inner.delay : 0 }
}

/** Ease-out cubic, the count-up curve. */
export const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3)

/** The number to show for `value` right now (counting up on first view, or from the old
    value after a change). For places that can't hold a <span>, e.g. SVG <text>; the caller
    gives the final value to assistive tech (an aria-label on the figure). */
export function useCountUp(value: number): number {
  const inner = useInnerMotion()
  const reduced = useReducedMotion()
  const [shown, setShown] = useState(() => (inner.animate ? 0 : value))
  const prev = useRef<number | null>(null)

  useEffect(() => {
    const isFirst = prev.current === null
    const from = isFirst ? (inner.animate ? 0 : value) : (prev.current as number)
    prev.current = value
    if (reduced || from === value) {
      setShown(value)
      return
    }
    let raf = 0
    let done = false
    const t0 = performance.now() + (isFirst ? inner.delay : 0)
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - t0) / FILL_MS))
      setShown(from + (value - from) * easeOutCubic(p))
      if (p < 1) raf = requestAnimationFrame(step)
      else done = true
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      // Interrupted (StrictMode's re-run, or a newer value): let the next run start from here.
      if (!done) prev.current = isFirst ? null : from
    }
    // `inner` is decided once at mount.
  }, [value, reduced]) // eslint-disable-line react-hooks/exhaustive-deps

  return shown
}
