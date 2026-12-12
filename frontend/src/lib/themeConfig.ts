/* Theme rule (docs/design/design-system.md, "Theme"): Auto is dark from the
   "switch to dark" time up to the "switch to light" time (local clock, wrapping
   past midnight), light otherwise. The two times default to DARK_START_HOUR:00
   and LIGHT_START_HOUR:00 and can be changed in Settings → Appearance (R11-12);
   they are stored in localStorage next to the theme choice.
   An explicit Light/Dark choice is stored in localStorage and overrides Auto;
   choosing Auto clears it.

   This file is DOM-free on purpose: vite.config.ts imports it to inline the
   boot script into index.html (so the theme is set before first paint), and
   the React side (lib/theme.tsx) imports the same functions. One source for
   the rule, no literals scattered around. */

export const DARK_START_HOUR = 19
export const LIGHT_START_HOUR = 7
export const THEME_STORAGE_KEY = 'fp-theme'
export const THEME_SCHEDULE_KEY = 'fp-theme-schedule'
/** Auto re-evaluates this often while the app is open. */
export const AUTO_RECHECK_MS = 60_000

export type ThemeMode = 'auto' | 'light' | 'dark'
export type Theme = 'light' | 'dark'
/** Auto's switch times, in minutes after local midnight (0–1439). */
export type ThemeSchedule = { dark: number; light: number }

export const DEFAULT_SCHEDULE: ThemeSchedule = { dark: DARK_START_HOUR * 60, light: LIGHT_START_HOUR * 60 }

const DAY_MINUTES = 24 * 60

/** Dark from `dark` up to (not including) `light`, wrapping past midnight. */
export function autoThemeAtMinute(minute: number, schedule: ThemeSchedule = DEFAULT_SCHEDULE): Theme {
  const { dark, light } = schedule
  const inDark = dark < light ? minute >= dark && minute < light : minute >= dark || minute < light
  return inDark ? 'dark' : 'light'
}

export function autoThemeAt(hour: number, schedule: ThemeSchedule = DEFAULT_SCHEDULE): Theme {
  return autoThemeAtMinute(hour * 60, schedule)
}

export function resolveTheme(mode: ThemeMode, now: Date = new Date(), schedule: ThemeSchedule = DEFAULT_SCHEDULE): Theme {
  return mode === 'auto' ? autoThemeAtMinute(now.getHours() * 60 + now.getMinutes(), schedule) : mode
}

export function parseMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'auto'
}

/** "19:30" → 1170; anything else → null. */
export function parseClock(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = /^(\d\d):(\d\d)$/.exec(value)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? h * 60 + min : null
}

/** 1170 → "19:30" (the value of an <input type="time">). */
export function formatClock(minute: number): string {
  const m = ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** A stored schedule ("{"dark":"19:30","light":"06:45"}") → minutes; junk, or equal times → the defaults. */
export function parseSchedule(value: unknown): ThemeSchedule {
  if (typeof value !== 'string') return DEFAULT_SCHEDULE
  try {
    const raw = JSON.parse(value) as { dark?: unknown; light?: unknown }
    const dark = parseClock(raw?.dark)
    const light = parseClock(raw?.light)
    return dark === null || light === null || dark === light ? DEFAULT_SCHEDULE : { dark, light }
  } catch {
    return DEFAULT_SCHEDULE
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function readStoredMode(storage: StorageLike | undefined): ThemeMode {
  try {
    return parseMode(storage?.getItem(THEME_STORAGE_KEY))
  } catch {
    return 'auto'
  }
}

export function storeMode(mode: ThemeMode, storage: StorageLike | undefined): void {
  try {
    if (mode === 'auto') storage?.removeItem(THEME_STORAGE_KEY)
    else storage?.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    /* private mode / storage disabled: the choice just doesn't persist */
  }
}

export function readStoredSchedule(storage: StorageLike | undefined): ThemeSchedule {
  try {
    return parseSchedule(storage?.getItem(THEME_SCHEDULE_KEY))
  } catch {
    return DEFAULT_SCHEDULE
  }
}

/** Saves the switch times; back at the defaults, the key is removed. */
export function storeSchedule(schedule: ThemeSchedule, storage: StorageLike | undefined): void {
  try {
    if (schedule.dark === DEFAULT_SCHEDULE.dark && schedule.light === DEFAULT_SCHEDULE.light) {
      storage?.removeItem(THEME_SCHEDULE_KEY)
    } else {
      storage?.setItem(THEME_SCHEDULE_KEY, JSON.stringify({ dark: formatClock(schedule.dark), light: formatClock(schedule.light) }))
    }
  } catch {
    /* private mode / storage disabled: the times just don't persist */
  }
}

/** "7:00 PM" / "6:45 AM" style clock label for minutes after midnight. */
export function clockLabel(minute: number): string {
  const m = ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  const hour = Math.floor(m / 60)
  return `${hour % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
}

/** "7:00 PM" style clock label for a whole hour. */
export function hourLabel(hour: number): string {
  return clockLabel(hour * 60)
}

/** The mode in words, for the theme control: "Auto · light until 7:00 PM". */
export function describeMode(mode: ThemeMode, now: Date = new Date(), schedule: ThemeSchedule = DEFAULT_SCHEDULE): string {
  if (mode === 'auto') {
    const theme = resolveTheme('auto', now, schedule)
    return `Auto · ${theme} until ${clockLabel(theme === 'dark' ? schedule.light : schedule.dark)}`
  }
  return `${mode === 'light' ? 'Light' : 'Dark'} · always, set by you`
}

/** Page background per theme, painted by the inline boot <style> before any
    CSS loads. Must match --bg in index.css. */
export const BOOT_BACKGROUND = { light: '#fdfdfc', dark: '#0c0c0d' } as const

/** Inline <head> style: the right canvas colour and color-scheme from the first frame. */
export function themeBootStyle(): string {
  return `html{background:${BOOT_BACKGROUND.light};color-scheme:light}html[data-theme="dark"]{background:${BOOT_BACKGROUND.dark};color-scheme:dark}`
}

/** Inline <head> script: sets data-theme / data-mode before React mounts.
    Mirrors readStoredMode / readStoredSchedule / autoThemeAtMinute in plain ES5. */
export function themeBootScript(): string {
  const k = JSON.stringify(THEME_STORAGE_KEY)
  const sk = JSON.stringify(THEME_SCHEDULE_KEY)
  return (
    `(function(){var d=document.documentElement,m=null,a=${DEFAULT_SCHEDULE.dark},b=${DEFAULT_SCHEDULE.light};` +
    `function p(v){var r=/^(\\d\\d):(\\d\\d)$/.exec(v||'');return r&&+r[1]<24&&+r[2]<60?r[1]*60+(+r[2]):null}` +
    `try{m=localStorage.getItem(${k});var s=JSON.parse(localStorage.getItem(${sk})||'null');` +
    `if(s){var x=p(s.dark),y=p(s.light);if(x!==null&&y!==null&&x!==y){a=x;b=y}}}catch(e){}` +
    `if(m!=='light'&&m!=='dark')m='auto';var n=new Date(),t=n.getHours()*60+n.getMinutes();` +
    `var k=a<b?(t>=a&&t<b):(t>=a||t<b);d.dataset.mode=m;d.dataset.theme=m==='auto'?(k?'dark':'light'):m;})();`
  )
}
