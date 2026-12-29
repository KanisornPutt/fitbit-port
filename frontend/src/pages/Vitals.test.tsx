import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../components/vitals/chartMath'
import type { AnomalyFlag, HrvTrend, VitalsResponse } from '../lib/api'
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
    recent: { avg_ms: 61, position: 'inside', dates: [addDays(today, -2), addDays(today, -1), today] },
    verdict: 'normal',
    line: trendLine(60),
    range_line: Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, -(6 - i)), low: 54, high: 66 })),
    steadiness: { status: 'steady', cv_pct: 4.2, usual_cv_pct_p80: 7.5 },
    ...over,
  }
}

function renderVitals(flags: Record<string, AnomalyFlag>, trend?: HrvTrend, rhythm?: VitalsResponse['rhythm']) {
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
              ...(rhythm ? { rhythm } : {}),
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

  it.each([[false, 'above'], [true, 'below']])('an alert with seen=%s puts the rhythm card %s the others (D-R2)', async (seen, side) => {
    const alerts = [{ id: 'a', start: '2026-11-29T02:10:00+07:00', end: '2026-11-29T05:40:00+07:00', seen }]
    renderVitals({ resting_heart_rate_bpm: ok(56, 1.5) }, undefined, { alerts, status: null })
    const rhythm = await screen.findByRole('region', { name: 'Irregular rhythm alerts' })
    const hr = await screen.findByTestId('hr-day-card')
    const mask = side === 'above' ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING
    expect(rhythm.compareDocumentPosition(hr) & mask).toBeTruthy()
  })


  it('tells the flagged story, keeps HRV on top with the flagged vital next, and labels the flag in words', async () => {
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
    // Odd count: HRV leads and spans both columns, so every row below it is even (D-V8).
    expect(cards[0]).toHaveAttribute('data-vital', 'heart_rate_variability_ms')
    expect(cards[0].className).toMatch(/@\[704px\]:col-span-2/)
    expect(cards.slice(1).every((c) => !/col-span-2/.test(c.className))).toBe(true)
    expect(cards[1]).toHaveAttribute('data-vital', 'resting_heart_rate_bpm')

    const rhr = within(cards[1])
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
      ['bouncing_back', { position: 'below', days_below: 6 }, 'Bouncing back', /last 3 nights have recovered.*still catching up/, /Train as normal/],
      ['still_low', { position: 'below', days_below: 3 }, 'Still low', /still low.*for 3 days/, /Go easier/],
      ['still_low', { position: 'below', days_below: 1 }, 'Still low', /for 1 day\./, /Go easier/],
      ['dipping', { position: 'inside' }, 'Dipping', /a little low.*may just be chance/, /Nothing to fix yet/],
      ['normal', { position: 'inside' }, 'Normal', /normal for you/, /Nothing to change/],
      ['above_usual', { position: 'above' }, 'Above usual', /above your normal range/, /Carry on/],
    ] as const)('verdict %s %j: one tag, one sentence, what to do', async (verdict, over, tag, text, todo) => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend({ verdict, ...over }))
      const card = await hrvCard()
      expect(within(card).getByText(tag)).toBeInTheDocument()
      expect(within(card).getByTestId('hrv-verdict')).toHaveTextContent(text)
      expect(within(card).getByTestId('hrv-todo')).toHaveTextContent(todo)
      // The old tag said "Within usual" while the text said "Below your normal range".
      expect(within(card).queryByText('Within usual')).not.toBeInTheDocument()
      expect(within(card).getByText('Last 3 nights')).toBeInTheDocument()
      expect(card.querySelectorAll('circle[data-recent]')).toHaveLength(3)
    })

    it('only "Still low" uses the attention colour', async () => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend({ verdict: 'dipping' }))
      expect(within(await hrvCard()).getByText('Dipping').className).not.toMatch(/attention/)
    })

    it('with too few recent nights shows where the average sits, with no verdict or advice', async () => {
      renderVitals({ heart_rate_variability_ms: ok(60, 3) }, hrvTrend({ position: 'below', recent: null, verdict: null }))
      const card = await hrvCard()
      expect(within(card).getByTestId('hrv-average-only')).toHaveTextContent('Weekly average below your normal range')
      expect(within(card).getByText('Not enough recent nights')).toBeInTheDocument()
      expect(within(card).queryByTestId('hrv-verdict')).not.toBeInTheDocument()
      expect(within(card).queryByTestId('hrv-todo')).not.toBeInTheDocument()
      expect(within(card).queryByText('Last 3 nights')).not.toBeInTheDocument()
    })

    it('shows no verdict when there is no normal range yet', async () => {
      renderVitals(
        { heart_rate_variability_ms: { ...ok(0, 0), status: 'insufficient_baseline' } },
        hrvTrend({ position: null, range_low_ms: null, range_high_ms: null, verdict: null }),
      )
      const card = await hrvCard()
      expect(within(card).getByText('Baseline building')).toBeInTheDocument()
      expect(within(card).queryByTestId('hrv-verdict')).not.toBeInTheDocument()
    })

    it('the page headline does not call HRV within usual while it is still low', async () => {
      renderVitals(Object.fromEntries(KEYS.map((k) => [k, ok(60, 3)])), hrvTrend({ position: 'below', days_below: 4, verdict: 'still_low' }))
      const h1 = await screen.findByRole('heading', { level: 1 })
      expect(h1).toHaveTextContent('Your HRV is still low for you.')
      expect(screen.queryByText(/All five vitals/)).not.toBeInTheDocument()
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

    it('says so when the latest nights were unusually low', async () => {
      renderVitals(
        { heart_rate_variability_ms: ok(60, 3, { flagged: true, consecutive_count: 2, direction: 'below', status: 'ok' }) },
        hrvTrend({ position: 'below', days_below: 2, verdict: 'still_low' }),
      )
      const card = await hrvCard()
      expect(within(card).getByText('Still low')).toBeInTheDocument()
      expect(within(card).getByTestId('hrv-unusual')).toHaveTextContent('Your latest 2 nights were unusually low.')
    })
  })
})
