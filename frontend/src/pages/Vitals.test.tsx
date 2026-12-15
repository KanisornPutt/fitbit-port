import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../components/vitals/chartMath'
import type { AnomalyFlag, HrvTrend } from '../lib/api'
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

const trendLine = (v: number) => Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, -(6 - i)), value: v }))
function hrvTrend(over: Partial<HrvTrend> = {}): HrvTrend {
  return {
    nights_in_7: 7,
    avg_7d_ms: 60,
    range_low_ms: 54,
    range_high_ms: 66,
    position: 'inside',
    days_below: 0,
    line: trendLine(60),
    range_line: Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, -(6 - i)), low: 54, high: 66 })),
    steadiness: { status: 'steady', cv_pct: 4.2, usual_cv_pct_p80: 7.5 },
    ...over,
  }
}

function renderVitals(flags: Record<string, AnomalyFlag>, trend?: HrvTrend) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      // The heart-rate card (0.13) asks for its own day; it has its own tests.
      json: async () =>
        url.startsWith('/api/heart-rate')
          ? { date: today, minutes: [], sleep: [], workouts: [], resting_hr: null, waking_window: { start: '06:00', end: '22:00' }, dips: [], quietest_awake: null, minute_detail: 'none', last_synced: null }
          : {
              days: 28,
              metrics: Object.fromEntries(KEYS.map((k) => [k, metric(k, [56, 57, 55, 61, 61, 60, 62])])),
              anomaly_flags: flags,
              ...(trend ? { hrv_trend: trend } : {}),
            },
    })),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Vitals />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('Vitals', () => {
  it('puts the heart-rate-through-the-day card first, above the nightly cards (D-H1)', async () => {
    renderVitals({ resting_heart_rate_bpm: ok(56, 1.5), heart_rate_variability_ms: ok(60, 5) })
    const card = await screen.findByTestId('hr-day-card')
    const first = (await screen.findAllByRole('article'))[0]
    expect(card.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })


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
    // 7/28-day figures rounded sensibly (bpm to whole numbers); the 7-day figure is a CountUp span.
    expect(rhr.getByText('60', { selector: 'dd span' })).toBeInTheDocument()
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

  describe('HRV trend', () => {
    const hrvCard = async () => (await screen.findByText('Heart rate variability')).closest('article')!

    it('draws the 7-day line and the shaded normal range, and labels the figure', async () => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend())
      const card = await hrvCard()
      expect(within(card).getByTestId('hrv-avg-line')).toBeInTheDocument()
      expect(within(card).getByTestId('hrv-range')).toBeInTheDocument()
      expect(card.querySelector('rect[data-band]')).toBeNull()
      expect(within(card).getByText('Normal range')).toBeInTheDocument()
      expect(within(card).getByText('54–66')).toBeInTheDocument()
      expect(within(card).queryByText('Usual range')).not.toBeInTheDocument()
    })

    it('keeps the usual range and band on other vitals', async () => {
      renderVitals({ resting_heart_rate_bpm: ok(60, 3) }, hrvTrend())
      const card = (await screen.findByText('Resting heart rate')).closest('article')!
      expect(within(card).getByText('Usual range')).toBeInTheDocument()
      expect(card.querySelector('rect[data-band]')).not.toBeNull()
      expect(within(card).queryByTestId('hrv-avg-line')).not.toBeInTheDocument()
    })

    it.each([
      [{ position: 'inside' as const }, 'Inside your normal range'],
      [{ position: 'above' as const }, 'Above your normal range'],
      [{ position: 'below' as const, days_below: 3 }, 'Below your normal range for 3 days'],
      [{ position: 'below' as const, days_below: 1 }, 'Below your normal range for 1 day'],
    ])('verdict %j reads %s', async (over, text) => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend(over))
      const card = await hrvCard()
      expect(within(card).getByTestId('hrv-verdict')).toHaveTextContent(text)
    })

    it('shows no verdict when there is no position', async () => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend({ position: null, range_low_ms: null, range_high_ms: null }))
      const card = await hrvCard()
      expect(within(card).queryByTestId('hrv-verdict')).not.toBeInTheDocument()
    })

    it.each([
      ['steady', 'Steady'],
      ['less_steady', 'Less steady than usual'],
      ['not_enough_nights', 'Not enough nights yet'],
      ['not_enough_history', 'Needs about a month of nights'],
    ] as const)('steadiness %s reads %s, with the numbers in a tooltip', async (status, text) => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend({ steadiness: { status, cv_pct: 9.1, usual_cv_pct_p80: 7.5 } }))
      const card = await hrvCard()
      const line = within(card).getByTestId('hrv-steadiness')
      expect(line).toHaveTextContent(text)
      expect(within(line).getByRole('tooltip')).toHaveTextContent(/stress, poor sleep or getting ill/)
      expect(within(line).getByRole('tooltip')).toHaveTextContent(/9\.1%/)
    })

    it('keeps the anomaly pill alongside the trend verdict', async () => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3, { flagged: true, consecutive_count: 2, direction: 'below', status: 'ok' }) }, hrvTrend({ position: 'below', days_below: 2 }))
      const card = await hrvCard()
      expect(within(card).getByText(/Below usual · 2 nights/)).toBeInTheDocument()
      expect(within(card).getByTestId('hrv-verdict')).toHaveTextContent('Below your normal range for 2 days')
    })
  })
})
