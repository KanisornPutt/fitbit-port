/* Theme state for React: Auto / Light / Dark (docs/design/design-system.md, "Theme").
   The inline boot script in index.html (themeBootScript) has already set
   html[data-theme] before first paint; this provider takes over from there,
   re-checks Auto every minute and persists explicit choices and Auto's
   switch times. */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AUTO_RECHECK_MS,
  type Theme,
  type ThemeMode,
  type ThemeSchedule,
  describeMode,
  readStoredMode,
  readStoredSchedule,
  resolveTheme,
  storeMode,
  storeSchedule,
} from './themeConfig'

type ThemeState = {
  mode: ThemeMode
  theme: Theme
  /** e.g. "Auto · light until 7:00 PM" */
  description: string
  setMode: (mode: ThemeMode) => void
  /** Auto's switch times (R11-12). */
  schedule: ThemeSchedule
  setSchedule: (schedule: ThemeSchedule) => void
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
  const [schedule, setScheduleState] = useState<ThemeSchedule>(() => readStoredSchedule(storage()))
  const [clock, setClock] = useState(() => now())

  // Auto follows the local clock: re-evaluate every minute, no reload needed.
  useEffect(() => {
    const id = window.setInterval(() => setClock(now()), AUTO_RECHECK_MS)
    return () => window.clearInterval(id)
  }, [now])

  const theme = resolveTheme(mode, clock, schedule)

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

  const setSchedule = useCallback(
    (next: ThemeSchedule) => {
      if (next.dark === next.light) return
      storeSchedule(next, storage())
      setScheduleState(next)
      setClock(now())
    },
    [now],
  )

  const value = useMemo(
    () => ({ mode, theme, description: describeMode(mode, clock, schedule), setMode, schedule, setSchedule }),
    [mode, theme, clock, schedule, setMode, setSchedule],
  )
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}

/** Kept for existing imports; the one reduced-motion check lives in lib/motion.ts. */
export { useReducedMotion as usePrefersReducedMotion } from './motion'
