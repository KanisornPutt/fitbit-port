import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeartLoadWeek } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import { renderWithProviders } from '../checkin/testUtils'
import { makeWeek } from '../heartload/testFixtures'
import { LoadRecoveryPair, loadPoints, pairWindow, trendWord } from './LoadRecoveryPair'

const pts = (vals: number[]) => vals.map((value, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, value }))

describe('trendWord', () => {
  it('reads rising / falling only when the line moves at least 5% of the average', () => {
    expect(trendWord(pts([50, 55, 60, 65, 70]))).toBe('rising')
    expect(trendWord(pts([70, 65, 60, 55, 50]))).toBe('falling')
    // A small tilt (about 2% across the window) is steady, not "rising".
    expect(trendWord(pts([60, 60.3, 60.6, 60.9, 61.2]))).toBe('steady')
  })
  it('has no word under 4 days', () => {
    expect(trendWord(pts([1, 2, 3]))).toBeNull()
  })
})

describe('loadPoints', () => {
  it('takes the window days that have a value, across weeks', () => {
    const w: HeartLoadWeek[] = [makeWeek('2026-11-30'), makeWeek('2026-12-07')]
    w[1].days[3].load = null
    const got = loadPoints(w, '2026-12-04', '2026-12-10')
    expect(got.map((p) => p.date)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'])
  })
})

describe('pairWindow', () => {
  const w = ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map((m) => makeWeek(m))
  it('this week: the last 14 days, to today', () => {
    expect(pairWindow(w, 3, '2026-12-17')).toEqual({ start: '2026-12-04', end: '2026-12-17', current: true })
  })
  it('an earlier week: that week and the one before', () => {
    expect(pairWindow(w, 2, '2026-12-17')).toEqual({ start: '2026-11-30', end: '2026-12-13', current: false })
    expect(pairWindow(w, 0, '2026-12-17')).toEqual({ start: '2026-11-16', end: '2026-11-29', current: false })
  })
})

describe('LoadRecoveryPair', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 13, 10, 0))
    // HRV falls over the window.
    const points = Array.from({ length: 14 }, (_, i) => ({ date: localDateKey(new Date(2026, 10, 30 + i)), value: 60 - i }))
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ points }) })))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('draws heart load beside HRV with a word for each, and names the pattern', async () => {
    const w = [makeWeek('2026-11-30'), makeWeek('2026-12-07')]
    w.flatMap((x) => x.days).forEach((d, i) => (d.load = 40 + i * 5))
    renderWithProviders(<LoadRecoveryPair weeks={w} idx={1} />)
    expect(within(screen.getByTestId('pair-load')).getByText('Load · heart load')).toBeInTheDocument()
    expect(within(screen.getByTestId('pair-load')).getByTestId('pair-trend')).toHaveTextContent('rising')
    await waitFor(() => expect(within(screen.getByTestId('pair-hrv')).getByTestId('pair-trend')).toHaveTextContent('falling'))
    expect(screen.getByTestId('tl-pair-line')).toHaveTextContent('Heart load is rising and HRV is falling')
    expect(screen.getByTestId('tl-pair-line')).toHaveTextContent('the pattern to watch')
    expect(screen.getByTestId('tl-pair-h')).toHaveTextContent('Day by day · last 14 days')
  })
})
