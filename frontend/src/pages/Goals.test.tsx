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
    if (url.startsWith('/api/goals/') && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
      return { ok: true, status: init.method === 'DELETE' ? 204 : 200, json: async () => ({}) }
    }
    if (url.startsWith('/api/goals/series')) {
      return { ok: true, json: async () => ({ metric: 'x', points: [], latest: null, avg_7d: null, avg_28d: 30 }) }
    }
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
    const card = await screen.findByRole('article', { name: 'Steps · every day' })
    expect(within(card).getByText('8,000')).toBeInTheDocument()
    expect(within(card).getByText('10,000')).toBeInTheDocument()
    expect(within(card).getByText('80%')).toBeInTheDocument()
    expect(within(card).getByText('2,000 to go')).toBeInTheDocument()
  })

  it('lets the header actions wrap so they never spill out of a narrow card', async () => {
    mockApi([steps()])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Steps · every day' })
    const actions = within(card).getByRole('button', { name: /edit steps/i }).parentElement as HTMLElement
    expect(actions).toHaveClass('flex-wrap')
    expect(actions).toHaveClass('min-w-0')
  })

  it('shows recent history with days met and the current streak', async () => {
    const points = [5, 4, 3, 2, 1].map((n, i) => ({ date: daysBack(n), value: i === 0 ? 6000 : 11000 }))
    mockApi([steps()], { steps: points })
    renderGoals()
    expect(await screen.findByText('4-day streak')).toBeInTheDocument()
    expect(screen.getByText(/4 of 5 days/)).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /goal met on 4 of 5 days; current streak 4 days/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /you hit your steps goal on 4 of the last 5 days/i })).toBeInTheDocument()
  })

  it('shows a no-data hint for a goal with no synced metric history', async () => {
    mockApi([{ id: 2, metric: 'active_energy_kcal', target: 400, created_at: '2026-11-20T00:00:00+00:00', current: null, current_date: null, direction: 'higher', progress: null, met: null, in_progress: false }])
    renderGoals()
    expect(await screen.findByText(/no synced data yet/i)).toBeInTheDocument()
    expect(screen.getByText('No data yet')).toBeInTheDocument()
  })

  it('submits a new goal from a metric chip and a suggested target', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /active zone minutes/i }))
    fireEvent.click(screen.getByRole('button', { name: '5h' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'active_zone_minutes', target: 300 }) }),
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
    const card = await screen.findByRole('article', { name: 'Steps · every day' })
    expect(within(card).getByText('In progress')).toBeInTheDocument()
    expect(within(card).getByText(/today so far/i)).toBeInTheDocument()
    expect(within(card).queryByText(/to go/)).not.toBeInTheDocument()
  })

  it("uses the backend's direction-aware met for a lower-is-better goal", async () => {
    // Backlog C7: a value under a lower-is-better target is met (no goal needs this today; the direction code stays).
    mockApi([{ id: 4, metric: 'total_calories_kcal', target: 60, created_at: '2026-11-20T00:00:00+00:00', current: 55, current_date: daysBack(1), direction: 'lower', progress: 1, met: true, in_progress: false }])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Total calories · every day' })
    expect(within(card).getByText(/lower is better/i)).toBeInTheDocument()
    expect(within(card).getByText('Met')).toBeInTheDocument()
  })

  it('disables the kind you already have and no longer shows the not-available notices', async () => {
    mockApi([steps()])
    renderGoals()
    expect(await screen.findByRole('button', { name: 'Every day' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Days a week' })).toBeEnabled()
    expect(screen.getByText(/you already have one — edit it from its card/i)).toBeInTheDocument()
    expect(screen.queryByText(/can't be edited or removed/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/sleep goals aren't available/i)).not.toBeInTheDocument()
  })

  it('edits a goal target with PATCH', async () => {
    const fetchMock = mockApi([steps()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit steps/i }))
    fireEvent.change(screen.getByLabelText(/new target/i), { target: { value: '9000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ target: 9000 }) }))
    })
  })

  it('asks in the page before deleting, and only DELETEs on confirm', async () => {
    const fetchMock = mockApi([steps()])
    const confirm = vi.spyOn(window, 'confirm')
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /delete steps/i }))
    expect(fetchMock).not.toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'DELETE' }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^delete goal$/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'DELETE' }))
    })
    expect(confirm).not.toHaveBeenCalled()
  })

  it('cancelling the delete confirmation keeps the goal', async () => {
    const fetchMock = mockApi([steps()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /delete steps/i }))
    fireEvent.click(screen.getByRole('button', { name: /keep it/i }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'DELETE' }))
  })

  it('shows a weekly active-zone-minutes goal with its daily progress', async () => {
    const monday = daysBack(0)
    const daily = Array.from({ length: 7 }, (_, i) => ({ date: monday, value: i === 0 ? 40 : null }))
    mockApi([
      { id: 5, metric: 'active_zone_minutes', target: 150, created_at: '2026-11-20T00:00:00+00:00', current: 40, current_date: monday, direction: 'higher', progress: 0.27, met: false, in_progress: true, period: 'week', period_start: monday, daily },
    ])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    expect(within(card).getByText(/this week so far/i)).toBeInTheDocument()
    expect(within(card).getByText('In progress')).toBeInTheDocument()
    expect(within(card).getByRole('group', { name: /this week: 40m of 2h 30m/i })).toBeInTheDocument()
  })

  it('opens the last 8 weeks, shows a tapped week\'s days, and goes back to this week from "now"', async () => {
    const monday = daysBack(0)
    const daily = Array.from({ length: 7 }, (_, i) => ({ date: monday, value: i === 0 ? 40 : null }))
    const past = Array.from({ length: 8 }, (_, w) => {
      const start = `2026-10-${String(19 + w).padStart(2, '0')}` // dates only need to differ here
      return { start, end: start, daily: Array.from({ length: 7 }, () => ({ date: start, value: 10 * (w + 1) })), total: 70 * (w + 1), days_with_data: 7, met: 70 * (w + 1) >= 150 }
    })
    mockApi([
      {
        id: 5, metric: 'active_zone_minutes', target: 150, created_at: '2026-11-20T00:00:00+00:00', current: 40, current_date: monday, direction: 'higher',
        progress: 0.27, met: false, in_progress: true, period: 'week', period_start: monday, daily, past_weeks: past,
      },
    ])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    fireEvent.click(within(card).getByRole('button', { name: 'Last weeks' }))
    expect(within(card).getByTestId('past-weeks')).toHaveTextContent('Met in 6 of the last 8 weeks')
    // the newest week is picked first and its days are shown
    expect(within(card).getByRole('group', { name: /^the week of oct 26: 9h 20m of 2h 30m/i })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: /^Week of Oct 19: 1h 10m, not met/ }))
    expect(within(card).getByRole('button', { name: /^Week of Oct 19/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(card).getByRole('group', { name: /^the week of oct 19: 1h 10m of 2h 30m/i })).toBeInTheDocument()
    expect(within(card).getByText('1h 20m short')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Later week' }))
    expect(within(card).getByRole('group', { name: /^the week of oct 20:/i })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: /^This week so far/ }))
    expect(within(card).getByRole('button', { name: 'This week' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(card).getByText(/this week so far/i)).toBeInTheDocument()
  })

  it('shows no tabs when the server sends no past weeks', async () => {
    const monday = daysBack(0)
    const daily = Array.from({ length: 7 }, (_, i) => ({ date: monday, value: i === 0 ? 40 : null }))
    mockApi([
      { id: 5, metric: 'active_zone_minutes', target: 150, created_at: '2026-11-20T00:00:00+00:00', current: 40, current_date: monday, direction: 'higher', progress: 0.27, met: false, in_progress: true, period: 'week', period_start: monday, daily },
    ])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    expect(within(card).queryByRole('button', { name: 'Last weeks' })).toBeNull()
  })

  it('offers a sleep goal in hours and minutes, stored as minutes', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^sleep$/i }))
    fireEvent.click(screen.getByRole('button', { name: '8h' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'sleep_minutes_per_night', target: 480 }) }),
      )
    })
  })
})

const sleepGoal = (over: Json = {}) => ({
  id: 7, metric: 'sleep_minutes_per_night', target: 450, created_at: '2026-11-20T00:00:00+00:00',
  current: 420, current_date: daysBack(1), direction: 'higher', progress: 0.93, met: false, in_progress: false,
  ...over,
})

describe('time goals in hours and minutes', () => {
  it('shows a sleep goal target as 7h 30m, never 450', async () => {
    mockApi([sleepGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Sleep/ })
    expect(within(card).getByText('7h 30m')).toBeInTheDocument()
    expect(within(card).getByText('7h')).toBeInTheDocument()
    expect(within(card).getByText('30m to go')).toBeInTheDocument()
    expect(within(card).queryByText('450')).not.toBeInTheDocument()
  })

  it('sends minutes from an hours + minutes entry when adding', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^sleep$/i }))
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '7' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ body: JSON.stringify({ metric: 'sleep_minutes_per_night', target: 450 }) }),
      )
    })
  })

  it('edits a sleep goal with hours + minutes and PATCHes minutes', async () => {
    const fetchMock = mockApi([sleepGoal()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit sleep/i }))
    expect(screen.getByLabelText('Hours')).toHaveValue(7)
    expect(screen.getByLabelText('Minutes')).toHaveValue(30)
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '8' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/7', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ target: 495 }) }))
    })
  })

  it('rejects a zero or over-24-hour time', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^sleep$/i }))
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    expect(await screen.findByText(/enter a time above 0 and up to 24h/i)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '24' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    expect(await screen.findByText(/up to 24h/i)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/goals', expect.objectContaining({ method: 'POST' }))
  })

  it('stores a per-day active zone minutes target as daily x 7 and shows the other unit', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /active zone minutes/i }))
    expect(screen.getByLabelText('Hours')).toHaveValue(2)
    expect(screen.getByText('≈ 21 min a day')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Per day' }))
    expect(screen.getByLabelText('Minutes')).toHaveValue(21)
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '30' } })
    expect(screen.getByText('= 3h 30m a week')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ body: JSON.stringify({ metric: 'active_zone_minutes', target: 210 }) }),
      )
    })
  })

  it('shows the daily equivalent on the weekly active zone minutes card', async () => {
    const day = daysBack(0)
    const daily = Array.from({ length: 7 }, (_, i) => ({ date: day, value: i === 0 ? 40 : null }))
    mockApi([
      { id: 5, metric: 'active_zone_minutes', target: 150, created_at: '2026-11-20T00:00:00+00:00', current: 40, current_date: day, direction: 'higher', progress: 0.27, met: false, in_progress: true, period: 'week', period_start: day, daily },
    ])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    expect(within(card).getByText(/a week · about 21 min a day/)).toBeInTheDocument()
    expect(within(card).getByText(/even pace of about 21 min a day/)).toBeInTheDocument()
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
