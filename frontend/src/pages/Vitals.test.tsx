import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../components/vitals/chartMath'
import type { AnomalyFlag } from '../lib/api'
import { localDateKey } from '../lib/dates'
import { Vitals } from './Vitals'

const today = localDateKey()
const KEYS = [
  'heart_rate_variability_ms',
  'resting_heart_rate_bpm',
  'oxygen_saturation_avg_pct',
  'respiratory_rate_breaths_per_min',
  'skin_temp_nightly_celsius',
]

function metric(key: string, values: number[]) {
  return {
    metric: key,
    points: values.map((value, i) => ({ date: addDays(today, -(values.length - 1 - i)), value })),
    latest: values[values.length - 1],
    avg_7d: 60.24,
    avg_28d: 57.19,
  }
}
const ok = (mean: number, sd: number, extra: Partial<AnomalyFlag> = {}): AnomalyFlag => ({
  flagged: false,
  consecutive_count: 0,
  latest_z: 0,
  status: 'ok',
  baseline: { mean, stddev: sd, n: 28, valid: true },
  direction: 'above',
  z_threshold: 2,
  usual_range: { low: mean - 2 * sd, high: mean + 2 * sd },
  ...extra,
})

function renderVitals(flags: Record<string, AnomalyFlag>) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        days: 28,
        metrics: Object.fromEntries(KEYS.map((k) => [k, metric(k, [56, 57, 55, 61, 61, 60, 62])])),
        anomaly_flags: flags,
      }),
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <Vitals />
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('Vitals', () => {
  it('tells the flagged story, leads with the flagged vital and labels the flag in words', async () => {
    renderVitals({
      resting_heart_rate_bpm: ok(56.46, 1.5, { flagged: true, consecutive_count: 4, latest_z: 2.4 }),
      heart_rate_variability_ms: ok(120, 16.7),
      oxygen_saturation_avg_pct: ok(96.5, 0.9),
      respiratory_rate_breaths_per_min: ok(14.5, 0.5),
      skin_temp_nightly_celsius: ok(33, 0.6),
    })

    expect((await screen.findByRole('heading', { level: 1 })).textContent).toMatch(/resting heart rate has run above its usual range for 4 nights/i)
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(5)
    // Odd count: the lead (flagged) card spans both columns, so there's no orphan.
    expect(cards[0]).toHaveAttribute('data-vital', 'resting_heart_rate_bpm')
    expect(cards[0].className).toMatch(/@\[704px\]:col-span-2/)
    expect(cards.slice(1).every((c) => !/col-span-2/.test(c.className))).toBe(true)

    const rhr = within(cards[0])
    expect(rhr.getByText('Above usual · 4 nights')).toBeInTheDocument()
    // Usual range = baseline ± 2 SD, rounded like the metric.
    expect(rhr.getByText('53–59', { selector: 'dd' })).toBeInTheDocument()
    // 7/28-day figures rounded sensibly (bpm to whole numbers).
    expect(rhr.getByText('60', { selector: 'dd' })).toBeInTheDocument()
    expect(rhr.getByText('57', { selector: 'dd' })).toBeInTheDocument()
    expect(rhr.getByText(/▲ 4 nights above usual/)).toBeInTheDocument()

    // Unflagged vitals read "Within usual", the same words Today uses.
    expect(screen.getAllByText('Within usual')).toHaveLength(4)
  })

  it('shows a building baseline neutrally, never as within or outside', async () => {
    renderVitals({
      resting_heart_rate_bpm: { ...ok(0, 0), status: 'insufficient_baseline', baseline: { mean: null, stddev: null, n: 3, valid: false } },
      heart_rate_variability_ms: ok(120, 16.7),
      oxygen_saturation_avg_pct: ok(96.5, 0.9),
      respiratory_rate_breaths_per_min: ok(14.5, 0.5),
      skin_temp_nightly_celsius: ok(33, 0.6),
    })

    expect((await screen.findByRole('heading', { level: 1 })).textContent).toMatch(/All four vitals are within your usual range/)
    expect(screen.getByText('Baseline building')).toBeInTheDocument()
    expect(screen.queryByText(/above usual/i)).not.toBeInTheDocument()
  })
})
