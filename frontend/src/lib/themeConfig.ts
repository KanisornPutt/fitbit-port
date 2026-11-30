/* Theme rule (docs/design/design-system.md, "Theme"): Auto is dark from
   DARK_START_HOUR:00 to LIGHT_START_HOUR-1:59 local time, light otherwise.
   An explicit Light/Dark choice is stored in localStorage and overrides Auto;
   choosing Auto clears it.

   This file is DOM-free on purpose: vite.config.ts imports it to inline the
   boot script into index.html (so the theme is set before first paint), and
   the React side (lib/theme.tsx) imports the same functions. One source for
   the two hours, no literals scattered around. */

export const DARK_START_HOUR = 19
export const LIGHT_START_HOUR = 7
export const THEME_STORAGE_KEY = 'fp-theme'
/** Auto re-evaluates this often while the app is open. */
export const AUTO_RECHECK_MS = 60_000

export type ThemeMode = 'auto' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export function autoThemeAt(hour: number): Theme {
  return hour >= DARK_START_HOUR || hour < LIGHT_START_HOUR ? 'dark' : 'light'
}

export function resolveTheme(mode: ThemeMode, now: Date = new Date()): Theme {
  return mode === 'auto' ? autoThemeAt(now.getHours()) : mode
}

export function parseMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'auto'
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

/** "7:00 PM" style clock label for a whole hour. */
export function hourLabel(hour: number): string {
  return `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`
}

/** The mode in words, for the theme control: "Auto · light until 7:00 PM". */
export function describeMode(mode: ThemeMode, now: Date = new Date()): string {
  if (mode === 'auto') {
    const theme = resolveTheme('auto', now)
    return `Auto · ${theme} until ${hourLabel(theme === 'dark' ? LIGHT_START_HOUR : DARK_START_HOUR)}`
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

/** Inline <head> script: sets data-theme / data-mode before React mounts. */
export function themeBootScript(): string {
  return `(function(){var d=document.documentElement,m=null;try{m=localStorage.getItem(${JSON.stringify(
    THEME_STORAGE_KEY,
  )})}catch(e){}if(m!=='light'&&m!=='dark')m='auto';var h=new Date().getHours();d.dataset.mode=m;d.dataset.theme=m==='auto'?((h>=${DARK_START_HOUR}||h<${LIGHT_START_HOUR})?'dark':'light'):m;})();`
}
