/* Heart load on the pages: the Activity card and the Today tile, both from GET /api/heart-load. */

import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../components/checkin/testUtils'
import { MONDAYS, makeWeek } from '../components/heartload/testFixtures'
import { localDateKey } from '../lib/dates'
import { Activity } from './Activity'
import { Today } from './Today'

const weeks = MONDAYS.map((m, i) => (i === 7 ? makeWeek(m, { total: 520, target: 400, partial: true, to_go: 0, days_left: 3 }) : makeWeek(m)))

function mockApi(heartLoad: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('/api/heart-load')) return heartLoad === null ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => heartLoad }
      if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals: [] }) }
      if (url.startsWith('/api/trends/workouts')) return { ok: true, json: async () => ({ days: 365, workouts: [] }) }
      if (url.startsWith('/api/trends')) return { ok: true, json: async () => ({ metric: 'steps', points: [{ date: '2026-12-10', value: 8000 }], latest: null, avg_7d: 8000, avg_28d: 8000 }) }
      if (url.startsWith('/api/sleep')) return { ok: true, json: async () => ({ sessions: [], goal_minutes_per_night: 480 }) }
      if (url.startsWith('/api/summary'))
        return {
          ok: true,
          json: async () => ({
            date: localDateKey(), last_night_sleep: null, latest_sleep: null, vitals: {}, today_activity: { steps: null, active_energy_kcal: null },
            recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
            anomaly_flags: {},
          }),
        }
      if (url.startsWith('/api/journal')) return { ok: true, json: async () => ({ entries: [] }) }
      if (url.startsWith('/api/coach')) return { ok: true, json: async () => ({ notes: [] }) }
      return { ok: false, json: async () => ({}) }
    }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('Heart load on Activity', () => {
  it('shows the card once the data is in', async () => {
    mockApi({ today: '2026-12-22', recovery_normal: 70, weeks })
    renderWithProviders(<Activity />)
    const card = await screen.findByRole('article', { name: 'Heart load' })
    expect(within(card).getByTestId('hl-of')).toHaveTextContent('of 400 · 130%')
    expect(within(card).getByTestId('hl-chip')).toHaveTextContent('Heading for: Building fitness')
    expect(within(card).getByText('Past your usual week already')).toBeInTheDocument()
  })

  it('leaves the card out when heart load did not load, and the page still shows', async () => {
    mockApi(null)
    renderWithProviders(<Activity />)
    expect(await screen.findByRole('heading', { name: 'Active zone minutes' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'Heart load' })).toBeNull()
  })
})

describe('Heart load on Today', () => {
  it('shows the Heart load card with this week', async () => {
    mockApi({ today: '2026-12-22', recovery_normal: 70, weeks })
    renderWithProviders(<Today />)
    const link = await screen.findByTestId('hl-tile')
    expect(link).toHaveAttribute('href', '/activity#heart-load')
    const tile = link.closest('article')!
    expect(tile).toHaveTextContent('Heart load · this week')
    expect(tile).toHaveTextContent('130%')
    expect(tile).toHaveTextContent('Heading for: Building fitness')
    expect(screen.getByTestId('hl-lap2')).toBeInTheDocument()
  })
})
