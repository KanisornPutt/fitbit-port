import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../components/vitals/chartMath'
import { localDateKey } from '../lib/dates'
import { Insights } from './Insights'

const today = localDateKey()
const series = (metric: string, values: number[], endOffset: number) => ({
  metric,
  // values oldest -> newest, ending `endOffset` days before today
  points: values.map((value, i) => ({ date: addDays(today, endOffset - (values.length - 1 - i)), value })),
  latest: values[values.length - 1] ?? null,
  avg_7d: null,
  avg_28d: null,
})

function stubApi(insights: unknown, extra: Record<string, unknown> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      let body: unknown = insights
      const key = Object.keys(extra).find((k) => url.startsWith(k))
      if (key) return { ok: true, json: async () => extra[key] }
      if (url.startsWith('/api/trends')) {
        const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
        if (metric === 'steps') body = series(metric, [...Array(7).fill(8000), ...Array(7).fill(9000)], -1)
        else if (metric === 'sedentary_minutes') body = series(metric, [700, 720, 810, 820, 830, 690, 700, 700, 700, 700, 700, 850, 860, 900], -1)
        else body = series(metric, [], 0)
      }
      return { ok: true, json: async () => body }
    }),
  )
}

function renderInsights() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Insights />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const blank = { source: 'journal', n_yes: 0, n_no: 0, mean_yes: null, mean_no: null, diff: null }
const correlation = (factor: string, metric: string, n: number) => ({ ...blank, factor, metric, r: null, n, sufficient: false })
const FACTORS = ['caffeine', 'alcohol', 'late_meal', 'stress', 'gym']
const pendingAll = (n: number) =>
  ['heart_rate_variability_ms', 'resting_heart_rate_bpm'].flatMap((m) => FACTORS.map((f) => correlation(f, m, n)))

afterEach(() => vi.unstubAllGlobals())

describe('Insights', () => {
  it('collapses all not-enough-data correlations into one progress element', async () => {
    stubApi({
      recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
      anomaly_flags: {},
      training_load: { load_trend: 'unknown', recovery_trend: 'unknown', overreaching: false, valid: false, status: 'insufficient_data' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: pendingAll(3),
    })

    renderInsights()

    const progress = await screen.findByTestId('correlation-progress')
    expect(within(progress).getByText(/3 of 14 journal entries/)).toBeInTheDocument()
    expect(within(progress).getByText(/unlock at 14/)).toBeInTheDocument()
    expect(within(progress).getByText(/HRV and resting heart rate the next night/)).toBeInTheDocument()
    // No per-pair "not enough data yet (n=3)" rows any more.
    expect(screen.queryByText(/n=3/)).not.toBeInTheDocument()
    expect(screen.getAllByTestId('correlation-progress')).toHaveLength(1)
    // Training load says it's waiting for data rather than inventing a verdict.
    expect(screen.getByText(/not enough data yet/i)).toBeInTheDocument()
    expect(screen.getByText(/no current streak/i)).toBeInTheDocument()
  })

  it('uses the thresholds the API returns, not built-in numbers (R2-13)', async () => {
    stubApi({
      recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
      anomaly_flags: {},
      training_load: { load_trend: 'unknown', recovery_trend: 'unknown', overreaching: false, valid: false, status: 'insufficient_data' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 21, correlation_min_per_group: 5, sedentary_min_streak_days: 5, training_lookback_days: 10 },
      journal_correlations: pendingAll(3),
    })

    renderInsights()

    const progress = await screen.findByTestId('correlation-progress')
    expect(within(progress).getByText(/3 of 21 journal entries/)).toBeInTheDocument()
    expect(screen.getByText(/5 days gets flagged/)).toBeInTheDocument()
    expect(screen.getByText('last 10 days')).toBeInTheDocument()
  })

  it('backs the overreaching verdict and shows computed correlations as strength bars', async () => {
    stubApi({
      recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: 62, subscores: { hrv: 55, resting_heart_rate: 60, sleep: 70 }, valid: true, status: 'ok' },
      anomaly_flags: {},
      training_load: { load_trend: 'rising', recovery_trend: 'falling', overreaching: true, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 3, flagged: true, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: [{ factor: 'alcohol', metric: 'heart_rate_variability_ms', r: -0.42, n: 20, sufficient: true, source: 'journal', n_yes: 6, n_no: 14, mean_yes: 50, mean_no: 58, diff: -8 }],
    })

    renderInsights()

    expect(await screen.findByText(/a sign of overreaching/i)).toBeInTheDocument()
    expect(screen.getByText('Overreaching')).toBeInTheDocument()
    expect(screen.getByText(/Load · active zone minutes/)).toBeInTheDocument()
    expect(screen.getByText(/Recovery · HRV/)).toBeInTheDocument()
    expect(screen.getByText('After days with alcohol, your HRV averaged 8 ms lower (6 nights vs 14).')).toBeInTheDocument()
    expect(screen.getByText('from your journal')).toBeInTheDocument()
    expect(screen.getByText('moderate')).toBeInTheDocument()
    // r and n are in the tooltip, not the main text.
    expect(screen.getByRole('tooltip')).toHaveTextContent(/r = −0.42 over 20 nights/)
    expect(screen.getByText('What moves your HRV')).toBeInTheDocument()
    expect(screen.getByText(/Patterns in your own data, not proof of cause\. Many habits are checked/)).toBeInTheDocument()
    expect(screen.queryByTestId('correlation-progress')).not.toBeInTheDocument()
    // "3 days", never "3 day(s)".
    expect(screen.getAllByText(/3 days in a row/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/day\(s\)/)).not.toBeInTheDocument()
  })

  it('compares this week with last week, label and values in one row', async () => {
    stubApi({
      recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
      anomaly_flags: {
        resting_heart_rate_bpm: { flagged: true, consecutive_count: 4, latest_z: 2.4, status: 'ok', baseline: { mean: 56, stddev: 1.5, n: 28, valid: true } },
      },
      training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: pendingAll(3),
    })

    renderInsights()

    expect(await screen.findByText(/no sign of overreaching/i)).toBeInTheDocument()
    const steps = await screen.findByText('9,000')
    const row = steps.closest('li')!
    expect(within(row).getByText('Steps')).toBeInTheDocument()
    expect(within(row).getByText(/\+13% better/)).toBeInTheDocument()
    expect(within(row).getByText(/was 8,000/)).toBeInTheDocument()
    // A flagged vital is pointed out, with a link to Vitals.
    expect(screen.getByText('resting heart rate')).toBeInTheDocument() // in the Vitals note
    expect(screen.getByRole('link', { name: /see vitals/i })).toHaveAttribute('href', '/vitals')
  })

  it('puts the coach note under the headline and the coach card below it', async () => {
    stubApi(
      {
        anomaly_flags: {},
        training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
        sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
        thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
        journal_correlations: pendingAll(3),
      },
      {
        '/api/page-notes/insights': { status: 'ok', page: 'insights', coach_day: today, text: 'A calm stretch.', created_at: '', model: 'sonnet', forces_left: 5 },
        '/api/coach/notes': { notes: [] },
      },
    )
    renderInsights()
    const note = await screen.findByText('A calm stretch.')
    const card = await screen.findByRole('region', { name: "Coach's view" })
    const headline = await screen.findByText(/no sign of overreaching/i)
    expect(headline.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(note.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // No weekly review on this stub server: the one coach card offers the chat review instead.
    expect(screen.getByRole('button', { name: 'Ask the coach for a weekly review' })).toBeInTheDocument()
    expect(screen.getAllByRole('region', { name: "Coach's view" })).toHaveLength(1)
  })

  it('writes automatic findings in plain words and shows locked rows with what is missing', async () => {
    const auto = { source: 'auto', sufficient: true }
    stubApi({
      anomaly_flags: {},
      training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: [
        { ...blank, ...auto, factor: 'workout_day', metric: 'heart_rate_variability_ms', r: 0.4, n: 65, n_yes: 24, n_no: 41, mean_yes: 66, mean_no: 58, diff: 8 },
        { ...blank, ...auto, factor: 'short_sleep', metric: 'heart_rate_variability_ms', r: -0.2, n: 40, n_yes: 12, n_no: 28, mean_yes: 52, mean_no: 58, diff: -6 },
        { ...blank, ...auto, factor: 'workout_day', metric: 'resting_heart_rate_bpm', r: -0.1, n: 65, n_yes: 24, n_no: 41, mean_yes: 54, mean_no: 55.2, diff: -1.2 },
        { ...blank, source: 'auto', sufficient: false, factor: 'late_bedtime', metric: 'heart_rate_variability_ms', r: null, n: 30, n_yes: 3, n_no: 27 },
        { ...blank, source: 'auto', sufficient: false, factor: 'late_bedtime', metric: 'resting_heart_rate_bpm', r: null, n: 30, n_yes: 3, n_no: 27 },
        ...pendingAll(3),
      ],
    })
    renderInsights()
    expect(await screen.findByText('After workout days, your HRV averaged 8 ms higher (24 nights vs 41).')).toBeInTheDocument()
    expect(screen.getByText('After a short night, your HRV that night averaged 6 ms lower (12 nights vs 28).')).toBeInTheDocument()
    expect(screen.getByText('After workout days, your resting heart rate averaged 1.2 bpm lower (24 nights vs 41).')).toBeInTheDocument()
    // Never a causal verb.
    expect(screen.queryByText(/\b(lowers|raises|boosts|causes|improves)\b/i)).not.toBeInTheDocument()
    // Auto findings are not marked as journal ones.
    expect(screen.queryByText('from your journal')).not.toBeInTheDocument()
    // Locked: once per factor, saying how many of the needed nights it has.
    expect(screen.getAllByText(/Late bedtime: 3 of 5 nights needed/)).toHaveLength(1)
    expect(screen.getByText(/3 of 14 journal entries/)).toBeInTheDocument()
  })

  it('locks a journal factor that has enough entries overall but too few yes days', async () => {
    stubApi({
      anomaly_flags: {},
      training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: [{ ...blank, factor: 'caffeine', metric: 'heart_rate_variability_ms', n: 20, n_yes: 1, n_no: 19 }],
    })
    renderInsights()
    expect(await screen.findByText(/Caffeine: 1 of 5 nights needed \(from your journal\)/)).toBeInTheDocument()
    expect(screen.queryByText(/journal entries/)).not.toBeInTheDocument()
  })

  it('shows only clear findings and folds the rest into one line with a toggle (RH-06)', async () => {
    const auto = { source: 'auto', sufficient: true }
    stubApi({
      anomaly_flags: {},
      training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, correlation_significance_z: 1.96, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: [
        { ...blank, ...auto, clear: true, factor: 'very_active_day', metric: 'resting_heart_rate_bpm', r: 0.34, n: 73, n_yes: 22, n_no: 51, mean_yes: 56.2, mean_no: 55, diff: 1.2 },
        { ...blank, ...auto, clear: false, factor: 'workout_day', metric: 'heart_rate_variability_ms', r: 0.11, n: 78, n_yes: 63, n_no: 15, mean_yes: 121, mean_no: 117.4, diff: 3.6 },
        { ...blank, ...auto, clear: false, factor: 'late_bedtime', metric: 'heart_rate_variability_ms', r: -0.11, n: 74, n_yes: 21, n_no: 53, mean_yes: 118, mean_no: 121.2, diff: -3.2 },
      ],
    })
    renderInsights()
    expect(await screen.findByText('After very active days, your resting heart rate averaged 1.2 bpm higher (22 nights vs 51).')).toBeInTheDocument()
    // The two unclear ones are folded, not listed as findings.
    expect(screen.queryByText(/After workout days/)).not.toBeInTheDocument()
    expect(screen.getByText(/2 other patterns checked, too weak to tell from chance\./)).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Show them' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide them' })).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('list', { name: 'Patterns with no clear link' })
    expect(within(list).getByText(/After workout days, your HRV averaged 3.6 ms higher/)).toBeInTheDocument()
    expect(within(list).getAllByText('no clear link')).toHaveLength(2)
  })

  it('says there is no clear link yet when nothing passes', async () => {
    stubApi({
      anomaly_flags: {},
      training_load: { load_trend: 'falling', recovery_trend: 'falling', overreaching: false, valid: true, status: 'ok' },
      sedentary: { current_streak_days: 0, flagged: false, threshold_minutes: 800 },
      thresholds: { correlation_min_entries: 14, correlation_min_per_group: 5, sedentary_min_streak_days: 3, training_lookback_days: 14 },
      journal_correlations: [
        { ...blank, source: 'auto', sufficient: true, clear: false, factor: 'workout_day', metric: 'heart_rate_variability_ms', r: 0.05, n: 78, n_yes: 63, n_no: 15, mean_yes: 120, mean_no: 119, diff: 1 },
      ],
    })
    renderInsights()
    expect(await screen.findByText(/No clear link yet\./)).toBeInTheDocument()
    expect(screen.getByText(/1 pattern checked, too weak to tell from chance\./)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Findings' })).not.toBeInTheDocument()
  })
})
