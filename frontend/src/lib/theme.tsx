/* Theme state for React: Auto / Light / Dark (docs/design/design-system.md, "Theme").
   The inline boot script in index.html (themeBootScript) has already set
   html[data-theme] before first paint; this provider takes over from there,
   re-checks Auto every minute and persists explicit choices. */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AUTO_RECHECK_MS,
  type Theme,
  type ThemeMode,
  describeMode,
  readStoredMode,
  resolveTheme,
  storeMode,
} from './themeConfig'

type ThemeState = {
  mode: ThemeMode
  theme: Theme
  /** e.g. "Auto · light until 7:00 PM" */
  description: string
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeState | null>(null)

function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export function applyTheme(theme: Theme, mode: ThemeMode, root: HTMLElement = document.documentElement) {
  root.dataset.theme = theme
  root.dataset.mode = mode
}

export function ThemeProvider({ children, now = () => new Date() }: { children: ReactNode; now?: () => Date }) {
  const [mode, setModeState] = useState<ThemeMode>(() => readStoredMode(storage()))
  const [clock, setClock] = useState(() => now())

  // Auto follows the local clock: re-evaluate every minute, no reload needed.
  useEffect(() => {
    const id = window.setInterval(() => setClock(now()), AUTO_RECHECK_MS)
    return () => window.clearInterval(id)
  }, [now])

  const theme = resolveTheme(mode, clock)

  useEffect(() => {
    applyTheme(theme, mode)
  }, [theme, mode])

  // Enable colour transitions only after the first paint, so load never animates.
  useEffect(() => {
    const id = requestAnimationFrame(() =>
      requestAnimationFrame(() => document.documentElement.classList.add('theme-ready')),
    )
    return () => cancelAnimationFrame(id)
  }, [])

  const setMode = useCallback(
    (next: ThemeMode) => {
      storeMode(next, storage())
      setModeState(next)
      setClock(now())
    },
    [now],
  )

  const value = useMemo(
    () => ({ mode, theme, description: describeMode(mode, clock), setMode }),
    [mode, theme, clock, setMode],
  )
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}

/** True when the user asked the OS for reduced motion (charts turn animation off). */
export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)'
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  const [reduced, setReduced] = useState(get)
  useEffect(() => {
    const mql = window.matchMedia?.(query)
    if (!mql) return
    const onChange = () => setReduced(mql.matches)
    mql.addEventListener?.('change', onChange)
    return () => mql.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}
