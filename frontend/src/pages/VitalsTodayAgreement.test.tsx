/* R2-12: Today's health monitor and the Vitals page read the same flags
   (including the API's usual range and direction), so they must say the same
   thing about a vital. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../components/vitals/chartMath'
import { localDateKey } from '../lib/dates'
import type { AnomalyFlag } from '../lib/api'
import { ThemeProvider } from '../lib/theme'
import { Today } from './Today'
import { Vitals } from './Vitals'

const today = localDateKey()
const metric = (key: string, values: number[]) => ({
  metric: key,
  points: values.map((value, i) => ({ date: addDays(today, -(values.length - 1 - i)), value })),
  latest: values[values.length - 1],
  avg_7d: 60,
  avg_28d: 58,
})
const flag = (over: Partial<AnomalyFlag>): AnomalyFlag => ({
  flagged: false,
  consecutive_count: 0,
  latest_z: 0,
  status: 'ok',
  baseline: { mean: 120, stddev: 10, n: 28, valid: true },
  direction: 'below',
  z_threshold: 2,
  usual_range: { low: 100, high: 140 },
  ...over,
})

// RHR flagged "above" a 53-59 band; HRV flagged "below" a 100-140 band.
const FLAGS: Record<string, AnomalyFlag> = {
  resting_heart_rate_bpm: flag({ flagged: true, consecutive_count: 3, direction: 'above', usual_range: { low: 53, high: 59 } }),
  heart_rate_variability_ms: flag({ flagged: true, consecutive_count: 2, direction: 'below' }),
}
const METRICS = {
  resting_heart_rate_bpm: metric('resting_heart_rate_bpm', [56, 57, 58, 60, 61, 62]),
  heart_rate_variability_ms: metric('heart_rate_variability_ms', [120, 118, 110, 95, 90]),
}

afterEach(() => vi.unstubAllGlobals())

function renderWith(ui: React.ReactElement) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      let body: unknown = {}
      if (url.startsWith('/api/summary'))
        body = {
          date: today,
          last_night_sleep: null,
          latest_sleep: null,
          vitals: METRICS,
          today_activity: { steps: null, active_energy_kcal: null },
          recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
          anomaly_flags: FLAGS,
        }
      else if (url.startsWith('/api/sleep')) body = { sessions: [], goal_minutes_per_night: 480 }
      else if (url.startsWith('/api/goals')) body = { goals: [] }
      else if (url.startsWith('/api/trends')) body = { metric: 'steps', points: [], latest: null, avg_7d: null, avg_28d: null }
      else if (url.startsWith('/api/journal')) body = { entries: [] }
      else if (url.startsWith('/api/vitals')) body = { days: 28, metrics: METRICS, anomaly_flags: FLAGS }
      return { ok: true, json: async () => body }
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

const seen = (root: HTMLElement) => ({
  rhr: !!within(root).queryByText('Above usual · 3 nights'),
  hrv: !!within(root).queryByText('Below usual · 2 nights'),
  range: !!within(root).queryAllByText('53–59').length,
})

describe('Today and Vitals agree on each vital (R2-12)', () => {
  it('show the same status words, direction and usual range', async () => {
    const t = renderWith(<Today />)
    await screen.findByText('Above usual · 3 nights')
    const today_ = seen(t.container)
    t.unmount()

    const v = renderWith(<Vitals />)
    await screen.findAllByText('Above usual · 3 nights')
    await screen.findAllByText('Below usual · 2 nights')
    const vitals_ = seen(v.container)

    expect(today_).toEqual({ rhr: true, hrv: true, range: true })
    expect(vitals_).toEqual(today_)
  })
})
