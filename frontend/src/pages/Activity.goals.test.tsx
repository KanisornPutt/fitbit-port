/* RG-18: the Activity page's goal lines come from the reference goal (every day first). */

import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../components/checkin/testUtils'
import { localDateKey } from '../lib/dates'
import { Activity } from './Activity'

type Json = Record<string, unknown>

function daysBack(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return localDateKey(d)
}

function mockApi(goals: Json[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals }) }
      if (url.startsWith('/api/trends/workouts')) return { ok: true, json: async () => ({ days: 365, workouts: [] }) }
      if (url.startsWith('/api/trends')) {
        const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
        const points = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ date: daysBack(n), value: metric === 'steps' ? 9000 : 25 }))
        return { ok: true, json: async () => ({ metric, points, latest: null, avg_7d: 25, avg_28d: 25 }) }
      }
      return { ok: false, json: async () => ({}) }
    }),
  )
}

const goal = (id: number, metric: string, target: number, created_at: string, days_per_week: number | null = null): Json => ({
  id, metric, target, created_at, days_per_week, current: null, current_date: null, direction: 'higher', progress: null, met: null, in_progress: false,
})

afterEach(() => vi.unstubAllGlobals())

describe('Activity goal lines (RG-18)', () => {
  it('draws the every-day steps goal even when a newer days-a-week goal exists', async () => {
    mockApi([goal(1, 'steps', 8000, '2026-11-01T00:00:00'), goal(2, 'steps', 10000, '2026-12-01T00:00:00', 5)])
    renderWithProviders(<Activity />)
    expect(await screen.findByText('8,000')).toBeInTheDocument()
    expect(screen.queryByText('10,000')).toBeNull()
  })

  it('falls back to the days-a-week steps goal when there is no every-day one', async () => {
    mockApi([goal(2, 'steps', 10000, '2026-12-01T00:00:00', 5)])
    renderWithProviders(<Activity />)
    expect(await screen.findByText('10,000')).toBeInTheDocument()
  })

  it('keeps the weekly total for zone minutes even with a days-a-week goal beside it', async () => {
    mockApi([goal(3, 'active_zone_minutes', 150, '2026-11-01T00:00:00'), goal(4, 'active_zone_minutes', 20, '2026-12-01T00:00:00', 5)])
    renderWithProviders(<Activity />)
    expect(await screen.findByText((_, el) => el?.tagName === 'SPAN' && /^This week.*of\s*150\s*min$/.test(el.textContent ?? ''))).toBeInTheDocument()
    expect(screen.queryByText(/Set a weekly active-minutes goal/)).toBeNull()
    expect(screen.queryByText(/goal 20\/day/i)).toBeNull()
  })

  it('draws the daily target as the zone-minutes goal line when only days a week exists', async () => {
    mockApi([goal(4, 'active_zone_minutes', 20, '2026-12-01T00:00:00', 5)])
    renderWithProviders(<Activity />)
    expect(await screen.findByText(/goal 20\/day/i)).toBeInTheDocument()
    expect(screen.queryByText(/Set a weekly active-minutes goal/)).toBeNull()
  })
})
