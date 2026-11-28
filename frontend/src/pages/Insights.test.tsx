import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Insights } from './Insights'

function renderInsights() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <Insights />
    </QueryClientProvider>,
  )
}

describe('Insights', () => {
  it('shows honest not-enough-data states when the journal has too few entries', async () => {
    // Mirrors the real journal's current state (~2 days of entries): every
    // correlation should report insufficient data, never a fabricated r.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          recovery: { score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
          anomaly_flags: {},
          training_load: { load_trend: 'unknown', recovery_trend: 'unknown', overreaching: false, valid: false, status: 'insufficient_data' },
          sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 600 },
          journal_correlations: [
            { factor: 'alcohol', metric: 'heart_rate_variability_ms', r: null, n: 2, sufficient: false },
            { factor: 'caffeine', metric: 'heart_rate_variability_ms', r: null, n: 2, sufficient: false },
          ],
        }),
      }),
    )

    renderInsights()

    // Training load section plus both journal correlation rows
    expect(await screen.findAllByText(/not enough data yet/i)).toHaveLength(3)
    expect(screen.getByText(/no current sedentary streak/i)).toBeInTheDocument()
  })

  it('surfaces a computed correlation once enough samples exist', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          recovery: { score: 62, subscores: { hrv: 55, resting_heart_rate: 60, sleep: 70 }, valid: true, status: 'ok' },
          anomaly_flags: {},
          training_load: { load_trend: 'rising', recovery_trend: 'falling', overreaching: true, valid: true, status: 'ok' },
          sedentary: { current_streak_days: 3, flagged: true, threshold_minutes: 600 },
          journal_correlations: [
            { factor: 'alcohol', metric: 'heart_rate_variability_ms', r: -0.42, n: 20, sufficient: true },
          ],
        }),
      }),
    )

    renderInsights()

    expect(await screen.findByText(/r=-0.42/i)).toBeInTheDocument()
    expect(screen.getByText(/overreaching/i)).toBeInTheDocument()
  })
})
