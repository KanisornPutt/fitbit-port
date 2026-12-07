/* The docked coach panel's remembered state (R4-12): width and collapsed. localStorage can be
   blocked or full, so every access is wrapped; the panel then simply starts from its defaults. */

const KEY = 'fp.coach.panel'

export const PANEL_MIN = 320
export const PANEL_DEFAULT = 380
/** The page must always keep this much room beside the panel. */
export const PAGE_MIN = 480
/** The docked panel exists from this window width up (below it the coach is a sheet). */
export const DOCK_FROM = 1100
/** The sidebar's width: 200 px from 768 px, 232 px from 1024 px (Shell.tsx). */
export function sidebarWidth(windowWidth: number): number {
  if (windowWidth >= 1024) return 232
  if (windowWidth >= 768) return 200
  return 0
}

export type PanelPrefs = { width: number; collapsed: boolean }

export function readPanelPrefs(): PanelPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return {
      width: typeof raw?.width === 'number' && Number.isFinite(raw.width) ? raw.width : PANEL_DEFAULT,
      collapsed: raw?.collapsed === true,
    }
  } catch {
    return { width: PANEL_DEFAULT, collapsed: false }
  }
}

export function writePanelPrefs(patch: Partial<PanelPrefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readPanelPrefs(), ...patch }))
  } catch {
    /* private mode / quota: the setting just isn't remembered */
  }
}

/** Widest the panel may be: half the window, and never so wide the page drops under PAGE_MIN. */
export function maxPanelWidth(windowWidth: number): number {
  return Math.max(PANEL_MIN, Math.floor(Math.min(windowWidth / 2, windowWidth - sidebarWidth(windowWidth) - PAGE_MIN)))
}

export function clampPanelWidth(width: number, windowWidth: number): number {
  return Math.round(Math.min(maxPanelWidth(windowWidth), Math.max(PANEL_MIN, width)))
}
