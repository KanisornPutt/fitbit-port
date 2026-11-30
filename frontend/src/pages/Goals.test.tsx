import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { historyStats } from '../components/goals/goalMeta'
import { localDateKey } from '../lib/dates'
import { Goals } from './Goals'

type Json = Record<string, unknown>

/** Routes fetch by URL: /api/goals -> goals, /api/trends -> trend points. */
function mockApi(goals: Json[], trendPoints: Record<string, { date: string; value: number }[]> = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/goals') && init?.method === 'POST') {
      return { ok: true, json: async () => ({ id: 99, ...JSON.parse(String(init.body)) }) }
    }
    if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals }) }
    if (url.startsWith('/api/trends')) {
      const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
      const points = trendPoints[metric] ?? []
      return {
        ok: true,
        json: async () => ({ metric, points, latest: points.at(-1)?.value ?? null, avg_7d: null, avg_28d: metric === 'steps' ? 8412 : null }),
      }
    }
    return { ok: false, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderGoals() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <Goals />
    </QueryClientProvider>,
  )
}

function daysBack(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return localDateKey(d)
}

const steps = (over: Json = {}) => ({
  id: 1, metric: 'steps', target: 10000, created_at: '2026-11-20T00:00:00+00:00',
  current: 8000, current_date: daysBack(1), direction: 'higher', progress: 0.8, met: false, in_progress: false,
  ...over,
})

afterEach(() => vi.unstubAllGlobals())

describe('Goals', () => {
  it('shows an inviting empty state and the add-goal flow when there are no goals', async () => {
    mockApi([])
    renderGoals()
    expect(await screen.findByText(/no goals yet/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /pick something to aim for/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /steps/i, pressed: true })).toBeInTheDocument()
  })

  it('renders a goal card with formatted current value, target and progress', async () => {
    mockApi([steps()])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Steps' })
    expect(within(card).getByText('8,000')).toBeInTheDocument()
    expect(within(card).getByText('10,000')).toBeInTheDocument()
    expect(within(card).getByText('80%')).toBeInTheDocument()
    expect(within(card).getByText('2,000 to go')).toBeInTheDocument()
  })

  it('shows recent history with days met and the current streak', async () => {
    const points = [5, 4, 3, 2, 1].map((n, i) => ({ date: daysBack(n), value: i === 0 ? 6000 : 11000 }))
    mockApi([steps()], { steps: points })
    renderGoals()
    expect(await screen.findByText('4-day streak')).toBeInTheDocument()
    expect(screen.getByText(/4 of 5 days/)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /goal met on 4 of 5 days; current streak 4 days/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /you hit your steps goal on 4 of the last 5 days/i })).toBeInTheDocument()
  })

  it('shows a no-data hint for a goal with no synced metric history', async () => {
    mockApi([{ id: 2, metric: 'heart_rate_variability_ms', target: 50, created_at: '2026-11-20T00:00:00+00:00', current: null, current_date: null, direction: 'higher', progress: null, met: null, in_progress: false }])
    renderGoals()
    expect(await screen.findByText(/no synced data yet/i)).toBeInTheDocument()
    expect(screen.getByText('No data yet')).toBeInTheDocument()
  })

  it('submits a new goal from a metric chip and a suggested target', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /active zone minutes/i }))
    fireEvent.click(screen.getByRole('button', { name: '45' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'active_zone_minutes_total', target: 45 }) }),
      )
    })
  })

  it('offers the 28-day average as a target and rejects an empty target', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    expect(await screen.findByText(/your 28-day average is/i)).toBeInTheDocument()
    expect(screen.getByText(/your avg/).closest('button')).toHaveTextContent('8,400 · your avg')
    fireEvent.change(screen.getByLabelText(/daily target/i), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    expect(await screen.findByText(/enter a target above zero/i)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/goals', expect.objectContaining({ method: 'POST' }))
  })

  it("marks today's accumulating value as in progress, not met or short", async () => {
    // Backlog C3: at 1:30 AM "6%" read as a final failure.
    mockApi([steps({ current: 467, current_date: localDateKey(), progress: 0.058, in_progress: true })])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Steps' })
    expect(within(card).getByText('In progress')).toBeInTheDocument()
    expect(within(card).getByText(/today so far/i)).toBeInTheDocument()
    expect(within(card).queryByText(/to go/)).not.toBeInTheDocument()
  })

  it("uses the backend's direction-aware met for a lower-is-better goal", async () => {
    // Backlog C7: RHR 55 vs target 60 is met (lower is better).
    mockApi([{ id: 4, metric: 'resting_heart_rate_bpm', target: 60, created_at: '2026-11-20T00:00:00+00:00', current: 55, current_date: daysBack(1), direction: 'lower', progress: 1, met: true, in_progress: false }])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Resting heart rate' })
    expect(within(card).getByText(/lower is better/i)).toBeInTheDocument()
    expect(within(card).getByText('Met')).toBeInTheDocument()
  })

  it('warns that a second goal for the same metric is added alongside, since edit/delete are not supported', async () => {
    mockApi([steps()])
    renderGoals()
    expect(await screen.findByText(/already have a steps goal/i)).toBeInTheDocument()
  })
})

describe('historyStats', () => {
  const today = '2026-11-30'
  it('skips an unfinished today and counts a streak back to the first miss', () => {
    const s = historyStats(
      [
        { date: '2026-11-26', value: 5000 },
        { date: '2026-11-27', value: 9000 },
        { date: '2026-11-28', value: 9500 },
        { date: '2026-11-29', value: 8100 },
        { date: '2026-11-30', value: 300 },
      ],
      8000, 'higher', today, today, true, 5,
    )
    expect(s.streak).toBe(3)
    expect(s.judged).toBe(4)
    expect(s.met).toBe(3)
    expect(s.days.at(-1)).toMatchObject({ today: true, met: null })
  })

  it('treats a missing day as a break and lower-is-better as met at or below target', () => {
    const s = historyStats(
      [
        { date: '2026-11-27', value: 58 },
        { date: '2026-11-29', value: 60 },
        { date: '2026-11-30', value: 57 },
      ],
      60, 'lower', today, today, false, 4,
    )
    expect(s.streak).toBe(2)
    expect(s.met).toBe(3)
  })
})
