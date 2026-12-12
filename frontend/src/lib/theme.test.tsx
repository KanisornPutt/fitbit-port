/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { ThemeProvider } from './theme'
import {
  AUTO_RECHECK_MS,
  DARK_START_HOUR,
  LIGHT_START_HOUR,
  THEME_SCHEDULE_KEY,
  THEME_STORAGE_KEY,
  autoThemeAt,
  parseSchedule,
  readStoredSchedule,
  storeSchedule,
  describeMode,
  readStoredMode,
  resolveTheme,
  storeMode,
  BOOT_BACKGROUND,
  themeBootScript,
} from './themeConfig'

const at = (h: number, m = 0) => new Date(2026, 10, 29, h, m)

describe('Auto theme boundaries', () => {
  it('uses named switch hours: dark from 19:00, light from 07:00', () => {
    expect(DARK_START_HOUR).toBe(19)
    expect(LIGHT_START_HOUR).toBe(7)
  })

  it('is dark from 19:00 to 06:59 and light from 07:00 to 18:59', () => {
    expect(resolveTheme('auto', at(18, 59))).toBe('light')
    expect(resolveTheme('auto', at(19, 0))).toBe('dark')
    expect(resolveTheme('auto', at(23, 59))).toBe('dark')
    expect(resolveTheme('auto', at(0, 0))).toBe('dark')
    expect(resolveTheme('auto', at(6, 59))).toBe('dark')
    expect(resolveTheme('auto', at(7, 0))).toBe('light')
    expect(resolveTheme('auto', at(12, 0))).toBe('light')
  })

  it('covers every hour of the day exactly once', () => {
    const dark = Array.from({ length: 24 }, (_, h) => autoThemeAt(h)).filter((t) => t === 'dark')
    expect(dark).toHaveLength(24 - DARK_START_HOUR + LIGHT_START_HOUR)
  })

  it('lets an explicit choice override the clock', () => {
    expect(resolveTheme('light', at(23))).toBe('light')
    expect(resolveTheme('dark', at(12))).toBe('dark')
  })

  it('states the mode in words', () => {
    expect(describeMode('auto', at(12))).toBe('Auto · light until 7:00 PM')
    expect(describeMode('auto', at(22))).toBe('Auto · dark until 7:00 AM')
    expect(describeMode('dark', at(12))).toBe('Dark · always, set by you')
  })
})

describe('override persistence', () => {
  beforeEach(() => localStorage.clear())

  it('stores Light/Dark and clears the key for Auto', () => {
    storeMode('dark', localStorage)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(readStoredMode(localStorage)).toBe('dark')
    storeMode('auto', localStorage)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(readStoredMode(localStorage)).toBe('auto')
  })

  it('treats junk or unavailable storage as Auto', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    expect(readStoredMode(localStorage)).toBe('auto')
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {},
    }
    expect(readStoredMode(broken)).toBe('auto')
    expect(() => storeMode('dark', broken)).not.toThrow()
  })
})

describe('boot script (runs before React, no flash)', () => {
  beforeEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.theme
    delete document.documentElement.dataset.mode
  })
  afterEach(() => vi.useRealTimers())

  const runBoot = () => new Function(themeBootScript())()

  it('applies Auto from the clock', () => {
    vi.useFakeTimers({ now: at(20) })
    runBoot()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.mode).toBe('auto')
  })

  it('paints the same page backgrounds as the CSS tokens', () => {
    const css = readFileSync(`${process.cwd()}/src/index.css`, 'utf8')
    expect(css).toContain(`--bg: ${BOOT_BACKGROUND.light};`)
    expect(css).toContain(`--bg: ${BOOT_BACKGROUND.dark};`)
  })

  it('applies a stored override', () => {
    vi.useFakeTimers({ now: at(20) })
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    runBoot()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.dataset.mode).toBe('light')
  })
})

describe('ThemeProvider + ThemeSwitch', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.useRealTimers())

  it('switches, persists the choice, and re-checks Auto every minute', () => {
    vi.useFakeTimers({ now: at(18, 59) })
    render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    const root = document.documentElement
    expect(root.dataset.theme).toBe('light')
    expect(screen.getByText(/light until 7:00 PM/)).toBeInTheDocument()

    // The clock crosses 19:00 while the app is open.
    act(() => {
      vi.advanceTimersByTime(AUTO_RECHECK_MS)
    })
    expect(root.dataset.theme).toBe('dark')

    act(() => screen.getByRole('radio', { name: /light/i }).click())
    expect(root.dataset.theme).toBe('light')
    expect(root.dataset.mode).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(screen.getByRole('radio', { name: /light/i })).toHaveAttribute('aria-checked', 'true')

    act(() => screen.getByRole('radio', { name: /auto/i }).click())
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(root.dataset.theme).toBe('dark')
  })
})

describe('Auto switch times you set (R11-12)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.useRealTimers())

  const evening = { dark: 21 * 60 + 30, light: 6 * 60 + 45 }

  it('follows the times to the minute, wrapping past midnight', () => {
    expect(resolveTheme('auto', at(21, 29), evening)).toBe('light')
    expect(resolveTheme('auto', at(21, 30), evening)).toBe('dark')
    expect(resolveTheme('auto', at(3, 0), evening)).toBe('dark')
    expect(resolveTheme('auto', at(6, 44), evening)).toBe('dark')
    expect(resolveTheme('auto', at(6, 45), evening)).toBe('light')
    expect(describeMode('auto', at(12), evening)).toBe('Auto · light until 9:30 PM')
    expect(describeMode('auto', at(23), evening)).toBe('Auto · dark until 6:45 AM')
  })

  it('works when dark comes before light on the same day', () => {
    const night = { dark: 60, light: 6 * 60 }
    expect(resolveTheme('auto', at(0, 59), night)).toBe('light')
    expect(resolveTheme('auto', at(1, 0), night)).toBe('dark')
    expect(resolveTheme('auto', at(5, 59), night)).toBe('dark')
    expect(resolveTheme('auto', at(6, 0), night)).toBe('light')
    expect(resolveTheme('auto', at(23, 0), night)).toBe('light')
  })

  it('stores the times, and removes the key at the defaults', () => {
    storeSchedule(evening, localStorage)
    expect(JSON.parse(localStorage.getItem(THEME_SCHEDULE_KEY)!)).toEqual({ dark: '21:30', light: '06:45' })
    expect(readStoredSchedule(localStorage)).toEqual(evening)
    storeSchedule({ dark: 19 * 60, light: 7 * 60 }, localStorage)
    expect(localStorage.getItem(THEME_SCHEDULE_KEY)).toBeNull()
  })

  it('falls back to the defaults for junk or equal times', () => {
    const defaults = { dark: DARK_START_HOUR * 60, light: LIGHT_START_HOUR * 60 }
    expect(parseSchedule('nope')).toEqual(defaults)
    expect(parseSchedule(JSON.stringify({ dark: '25:00', light: '07:00' }))).toEqual(defaults)
    expect(parseSchedule(JSON.stringify({ dark: '08:00', light: '08:00' }))).toEqual(defaults)
    expect(parseSchedule(null)).toEqual(defaults)
  })

  it('boot script uses the stored times', () => {
    delete document.documentElement.dataset.theme
    storeSchedule(evening, localStorage)
    vi.useFakeTimers({ now: at(20) })
    new Function(themeBootScript())()
    expect(document.documentElement.dataset.theme).toBe('light')
    vi.setSystemTime(at(21, 30))
    new Function(themeBootScript())()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('boot script ignores a broken stored schedule', () => {
    localStorage.setItem(THEME_SCHEDULE_KEY, '{oops')
    vi.useFakeTimers({ now: at(20) })
    new Function(themeBootScript())()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('the inputs change Auto, refuse equal times, and dim outside Auto', () => {
    vi.useFakeTimers({ now: at(20) })
    render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    )
    const root = document.documentElement
    const dark = screen.getByLabelText('Switch to dark mode at') as HTMLInputElement
    const light = screen.getByLabelText('Switch to light mode at') as HTMLInputElement
    expect(dark.value).toBe('19:00')
    expect(light.value).toBe('07:00')
    expect(root.dataset.theme).toBe('dark')

    fireEvent.change(dark, { target: { value: '21:30' } })
    expect(root.dataset.theme).toBe('light')
    expect(screen.getByText(/light until 9:30 PM/)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(THEME_SCHEDULE_KEY)!)).toEqual({ dark: '21:30', light: '07:00' })

    fireEvent.change(light, { target: { value: '21:30' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/different times/)
    expect(light.value).toBe('07:00')

    act(() => screen.getByRole('radio', { name: /dark/i }).click())
    expect(dark).toHaveAttribute('readonly')
    fireEvent.change(dark, { target: { value: '22:00' } })
    expect(JSON.parse(localStorage.getItem(THEME_SCHEDULE_KEY)!).dark).toBe('21:30')
  })
})
