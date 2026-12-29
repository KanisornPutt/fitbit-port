import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LastNightCard } from '../components/today/LastNightCard'
import { StepsCard } from '../components/today/StepsCard'
import type { SummaryResponse, SummarySleep } from '../lib/api'
import { ThemeProvider } from '../lib/theme'
import { Today } from './Today'

const night: SummarySleep = {
  id: 's1',
  start_time: '2026-11-28T02:29:00+07:00',
  end_time: '2026-11-28T09:22:00+07:00',
  night_date: '2026-11-28',
  type: 'STAGES',
  duration_minutes: 413,
  asleep_minutes: 389,
  time_to_bed: '2026-11-28T02:29:00+07:00',
  time_in_bed_minutes: 413,
  stage_minutes: { AWAKE: 24, LIGHT: 202, DEEP: 104, REM: 83 },
  segments: [
    { start: '2026-11-28T02:29:00+07:00', end: '2026-11-28T03:30:00+07:00', stage: 'LIGHT' },
    { start: '2026-11-28T03:30:00+07:00', end: '2026-11-28T04:30:00+07:00', stage: 'DEEP' },
    { start: '2026-11-28T04:30:00+07:00', end: '2026-11-28T05:15:00+07:00', stage: 'REM' },
    { start: '2026-11-28T05:15:00+07:00', end: '2026-11-28T09:22:00+07:00', stage: 'LIGHT' },
  ],
}

const flag = (flagged: boolean, count: number, z: number, mean: number, sd: number) => ({
  flagged,
  consecutive_count: count,
  latest_z: z,
  status: 'ok' as const,
  baseline: { mean, stddev: sd, n: 28, valid: true },
  direction: 'above' as const,
  z_threshold: 2,
  usual_range: { low: mean - 2 * sd, high: mean + 2 * sd },
})

const points = (vals: number[]) => vals.map((value, i) => ({ date: `2026-11-${String(20 + i).padStart(2, '0')}`, value }))

function summary(overrides: Partial<SummaryResponse> = {}): SummaryResponse {
  return {
    date: '2026-11-30',
    last_night_sleep: null,
    latest_sleep: night,
    vitals: {
      resting_heart_rate_bpm: { metric: 'resting_heart_rate_bpm', points: points([56, 57, 58, 59, 60, 61, 61, 60]), latest: 60, avg_7d: 60.2, avg_28d: 57.2 },
      heart_rate_variability_ms: { metric: 'heart_rate_variability_ms', points: points([120, 118, 122, 119, 121, 117, 120, 131]), latest: 131.5, avg_7d: 119, avg_28d: 120 },
    },
    today_activity: { steps: 1307, active_energy_kcal: null },
    recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: 69, subscores: { hrv: 77.4, resting_heart_rate: 54.6, sleep: 70.9 }, valid: true, status: 'ok' },
    anomaly_flags: {
      resting_heart_rate_bpm: flag(true, 4, 2.36, 56.46, 1.5),
      heart_rate_variability_ms: flag(false, 0, 0.68, 120.1, 16.7),
    },
    ...overrides,
  }
}

function mockApi(s: SummaryResponse) {
  const routes: Record<string, unknown> = {
    '/api/summary': s,
    '/api/sleep': {
      sessions: [{ ...night, asleep_minutes: 389, time_to_bed: night.start_time, time_in_bed_minutes: 413, interruptions: { count: 2, duration_minutes: 22 } }],
      goal_minutes_per_night: 480,
    },
    '/api/goals': { goals: [{ id: 2, metric: 'steps', target: 8000 }] },
    '/api/trends': { metric: 'steps', points: [{ date: '2026-11-29', value: 1605 }], latest: 1605, avg_7d: null, avg_28d: null },
    '/api/journal/options': {
      moods: [1, 2, 3, 4, 5].map((value) => ({ value, label: `Level ${value}` })),
      mood_tags: { pleasant: ['calm'], unpleasant: ['tired'] },
      factors: [{ id: 'work', label: 'Work' }],
      habits: [{ id: 'gym', label: 'Gym' }],
    },
    '/api/journal': { entries: [] },
    '/api/coach/notes': { notes: [] },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const key = Object.keys(routes).find((r) => url.startsWith(r))
      return Promise.resolve({ ok: !!key, json: () => Promise.resolve(key ? routes[key] : {}) })
    }),
  )
}

function renderToday() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>
          <Today />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

// The fixtures are dated 2026-11-30; pin "now" to that day (fake only Date,
// so query timers and promises run normally).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Today page', () => {
  beforeEach(() => mockApi(summary()))

  it('opens with the masthead and a data-generated story', async () => {
    renderToday()
    expect(screen.getByText('Field notes · Today')).toBeInTheDocument()
    expect(screen.getAllByText('Mon, Nov 30').length).toBeGreaterThan(0)
    const story = await screen.findByRole('heading', { level: 1 })
    expect(story).toHaveTextContent('resting heart rate has run high four nights running')
    expect(screen.getByText(/held back mostly by that heart rate/)).toBeInTheDocument()
  })

  it('links each card title to the page it comes from', async () => {
    renderToday()
    await screen.findByRole('img', { name: 'Recovery 69 of 100' })
    const href = (id: string) => screen.getByTestId(id).getAttribute('href')
    expect(href('rec-title')).toBe('/insights#training-load')
    expect(href('steps-title')).toBe('/activity#steps')
    expect(href('night-title')).toBe('/sleep')
    expect(href('hm-title')).toBe('/vitals')
    expect(await screen.findByTestId('j-title')).toHaveAttribute('href', '/journal')
    // The title stays the card's name, with where it goes said to screen readers.
    expect(screen.getByRole('link', { name: 'Steps today, open Activity' })).toBeInTheDocument()
  })

  it('shows recovery as a gauge with 0–100 component scores and a why', async () => {
    renderToday()
    const gauge = await screen.findByRole('img', { name: 'Recovery 69 of 100' })
    const card = gauge.closest('article')!
    expect(within(card).getByText('Normal day')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'Resting HR score 55 of 100' })).toBeInTheDocument()
    expect(within(card).getByText('60 bpm, high')).toBeInTheDocument()
    expect(within(card).getByText(/resting heart rate is the score pulling recovery down/i)).toBeInTheDocument()
  })

  it('says the HRV score is built from last night + the 7-day trend, parts in the tooltip', async () => {
    const base = summary()
    mockApi({ ...base, recovery: { ...base.recovery, hrv_parts: { last_night: 80, trend: 74, blend: 0.5 } } })
    renderToday()
    const gauge = await screen.findByRole('img', { name: 'Recovery 69 of 100' })
    const card = gauge.closest('article')!
    expect(within(card).getByTestId('hrv-built-from')).toHaveTextContent('last night + 7-day trend')
        expect(within(card).getByText(/Last night scores 80, the 7-day trend 74\. They count 50% and 50%/)).toBeInTheDocument()
  })

  it('falls back to last night only when the trend is missing', async () => {
    const base = summary()
    mockApi({ ...base, recovery: { ...base.recovery, hrv_parts: { last_night: 80, trend: null, blend: 0.5 } } })
    renderToday()
    const gauge = await screen.findByRole('img', { name: 'Recovery 69 of 100' })
    const card = gauge.closest('article')!
    expect(within(card).getByTestId('hrv-built-from')).toHaveTextContent('last night only — needs 3 nights this week')
    expect(within(card).getByText(/The 7-day trend needs 3 nights this week/)).toBeInTheDocument()
  })

  it('flags RHR with words, consistent with the anomaly flag', async () => {
    renderToday()
    const pill = await screen.findByText('Above usual · 4 nights')
    const card = pill.closest('article')!
    expect(pill).toBeInTheDocument()
    expect(within(card).getByText('Within usual')).toBeInTheDocument()
    expect(within(card).getByText('53–59')).toBeInTheDocument()
  })

  it('keeps the journal entry point', async () => {
    renderToday()
    expect(await screen.findByRole('heading', { name: 'How did today feel?' })).toBeInTheDocument()
    expect(await screen.findByRole('group', { name: 'How did today feel?' })).toBeInTheDocument()
    expect(screen.queryByText('Daily journal')).not.toBeInTheDocument()
  })

  it('shows an honest empty state when nothing has synced', async () => {
    mockApi(
      summary({
        latest_sleep: null,
        vitals: {},
        anomaly_flags: {},
        today_activity: { steps: null, active_energy_kcal: null },
        recovery: { scale: { centre: 70, rest_below: 58, easy_below: 64, ready_from: 82, component_worse_below: 63, component_better_from: 77 }, score: null, subscores: { hrv: null, resting_heart_rate: null, sleep: null }, valid: false, status: 'insufficient_data' },
      }),
    )
    renderToday()
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/nothing has synced yet/i)
    expect(screen.getByText('Not enough data yet')).toBeInTheDocument()
    expect(screen.getByText(/no sleep recorded in the past 7 days/i)).toBeInTheDocument()
    expect(screen.getByText('No heart readings yet')).toBeInTheDocument()
  })
})

describe('LastNightCard (backlog C5)', () => {
  const props = { goalMinutes: 480, today: '2026-11-30' }

  it('shows the latest synced night, dated, when last night is not synced yet', () => {
    render(<MemoryRouter><LastNightCard lastNight={null} latest={night} {...props} /></MemoryRouter>)
    expect(screen.getByText(/latest synced night · sat, nov 28/i)).toBeInTheDocument()
    expect(screen.getByText(/last night's sleep \(sun → mon\) hasn't synced yet/i)).toBeInTheDocument()
    expect(screen.getByText('6h 53m')).toBeInTheDocument() // in bed, still shown
    expect(screen.getAllByText('1h 31m short').length).toBeGreaterThan(0)
  })

  it('compares the goal with time asleep, and keeps both In bed and Asleep rows', () => {
    render(<MemoryRouter><LastNightCard lastNight={night} latest={night} {...props} /></MemoryRouter>)
    expect(screen.getByText('In bed')).toBeInTheDocument()
    expect(screen.getByText('Asleep')).toBeInTheDocument()
    expect(screen.getAllByText('1h 31m short').length).toBeGreaterThan(0) // 480 goal - 389 asleep
  })

  it('reads asleep time and bedtime from the summary entry itself (R2-11)', () => {
    render(<MemoryRouter><LastNightCard lastNight={night} latest={night} {...props} /></MemoryRouter>)
    expect(screen.getByText('6h 29m')).toBeInTheDocument() // asleep 389 min
    expect(screen.getByText('2:29 AM')).toBeInTheDocument() // to bed
  })

  it('shows last night without a caveat when it is synced', () => {
    render(<MemoryRouter><LastNightCard lastNight={night} latest={night} {...props} /></MemoryRouter>)
    expect(screen.queryByText(/hasn't synced yet/i)).not.toBeInTheDocument()
    expect(screen.getByText(/^last night · /i)).toBeInTheDocument()
  })

  it('shows the stage timeline under the range design', () => {
    const { container } = render(<MemoryRouter><LastNightCard lastNight={night} latest={night} {...props} /></MemoryRouter>)
    expect(screen.getByText('Through the night')).toBeInTheDocument()
    expect(container.querySelectorAll('rect[data-stage]')).toHaveLength(4)
  })

  it('only shows an empty state with no recent session at all', () => {
    render(<MemoryRouter><LastNightCard lastNight={null} latest={null} {...props} /></MemoryRouter>)
    expect(screen.getByText(/no sleep recorded in the past 7 days/i)).toBeInTheDocument()
  })
})

describe('StepsCard', () => {
  it('is in progress, with progress toward the goal and no verdict', () => {
    render(
      <MemoryRouter>
        <StepsCard stepsToday={1307} goal={8000} trend={undefined} today="2026-11-30" />
      </MemoryRouter>,
    )
    expect(screen.getByText('In progress')).toBeInTheDocument()
    expect(screen.getByText('16%')).toBeInTheDocument()
    expect(screen.getByText('6,693')).toBeInTheDocument()
    expect(screen.queryByText(/missed|met/i)).not.toBeInTheDocument()
  })

  it('says when today has not synced, citing the latest real day', () => {
    render(
      <MemoryRouter>
        <StepsCard
          stepsToday={null}
          goal={8000}
          trend={{ metric: 'steps', points: [{ date: '2026-11-29', value: 1605 }], latest: 1605, avg_7d: null, avg_28d: null }}
          today="2026-11-30"
        />
      </MemoryRouter>,
    )
    expect(screen.getByText("Today's steps haven't synced yet")).toBeInTheDocument()
    expect(screen.getByText(/sun, nov 29: 1,605 steps/i)).toBeInTheDocument()
  })
})

describe('Today page: coach notes placement', () => {
  it('puts the Coach notes panel below the top area and directly above Health monitor', async () => {
    mockApi(summary())
    renderToday()
    const coach = (await screen.findByRole('heading', { name: 'Coach notes' })).closest('section')!
    const journal = (await screen.findByRole('heading', { name: 'How did today feel?' })).closest('section')!
    expect(coach.contains(journal)).toBe(false)
    expect(journal.compareDocumentPosition(coach) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(coach.nextElementSibling).toHaveTextContent('Health monitor')
  })
})

describe('Today: irregular rhythm alert (RR-05)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('comes before the story', async () => {
    mockApi(summary({ rhythm_alerts: [{ id: 'a', start: '2026-11-29T02:10:00+07:00', end: '2026-11-29T05:40:00+07:00', seen: false }] }))
    renderToday()
    const banner = await screen.findByTestId('rhythm-banner')
    const story = document.getElementById('today-story')!
    expect(banner.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
