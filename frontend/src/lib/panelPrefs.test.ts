import { afterEach, describe, expect, it, vi } from 'vitest'
import { clampPanelWidth, maxPanelWidth, PANEL_DEFAULT, readPanelPrefs, writePanelPrefs } from './panelPrefs'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('panel width bounds', () => {
  it('is at most half the window and leaves the page 480 px beside the sidebar', () => {
    expect(maxPanelWidth(1280)).toBe(568) // 1280 - 232 - 480
    expect(maxPanelWidth(1920)).toBe(960) // half the window
    expect(maxPanelWidth(1100)).toBe(388)
  })

  it('clamps to 320 px at the narrow end and to the maximum at the wide end', () => {
    expect(clampPanelWidth(100, 1280)).toBe(320)
    expect(clampPanelWidth(5000, 1280)).toBe(568)
    expect(clampPanelWidth(5000, 1920)).toBe(960)
    expect(clampPanelWidth(400, 1280)).toBe(400)
  })
})

describe('remembered state', () => {
  it('starts from the defaults and round-trips', () => {
    expect(readPanelPrefs()).toEqual({ width: PANEL_DEFAULT, collapsed: false })
    writePanelPrefs({ width: 420 })
    writePanelPrefs({ collapsed: true })
    expect(readPanelPrefs()).toEqual({ width: 420, collapsed: true })
  })

  it('survives localStorage throwing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    expect(readPanelPrefs()).toEqual({ width: PANEL_DEFAULT, collapsed: false })
    expect(() => writePanelPrefs({ width: 400 })).not.toThrow()
  })

  it('ignores a corrupt stored value', () => {
    localStorage.setItem('fp.coach.panel', '{nope')
    expect(readPanelPrefs().width).toBe(PANEL_DEFAULT)
  })
})
