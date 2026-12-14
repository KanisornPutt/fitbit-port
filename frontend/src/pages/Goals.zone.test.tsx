/* Part B: active zone minutes on N days a week next to the weekly total (RG-17). */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Goals } from './Goals'

type Json = Record<string, unknown>

function mockApi(goals: Json[], series: Record<string, Json[]> = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
    if (url.startsWith('/api/goals/series') || url.startsWith('/api/trends')) {
      const points = series[metric] ?? []
      return { ok: true, json: async () => ({ metric, points, latest: null, avg_7d: null, avg_28d: 20 }) }
    }
    if (url.startsWith('/api/goals') && init?.method === 'POST') return { ok: true, json: async () => ({ id: 99, ...JSON.parse(String(init.body)) }) }
    if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals, results: [] }) }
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

afterEach(() => vi.unstubAllGlobals())

const day = (date: string, value: number | null, status: string) => ({ date, value, status })
const azmDays = (over: Json = {}) => ({
  id: 4, metric: 'active_zone_minutes', kind: 'days_a_week', target: 20, days_per_week: 5, created_at: '2026-11-20T00:00:00+00:00', direction: 'higher',
  period: 'week', period_start: '2026-12-14',
  daily: [day('2026-12-14', 30, 'hit'), day('2026-12-15', 10, 'miss'), day('2026-12-16', 25, 'hit'), day('2026-12-17', 5, 'to_come'),
    day('2026-12-18', null, 'to_come'), day('2026-12-19', null, 'to_come'), day('2026-12-20', null, 'to_come')],
  hits: 2, needed: 5, met: false, in_progress: true, current: 5, current_date: '2026-12-17', progress: 0.4,
  past_weeks: [{ start: '2026-12-07', end: '2026-12-13', daily: [day('2026-12-07', 30, 'hit'), day('2026-12-08', 5, 'miss')], hits: 4, needed: 5, met: false }],
  ...over,
})
const azmWeekly = (over: Json = {}) => ({
  id: 5, metric: 'active_zone_minutes', kind: 'weekly_total', target: 150, days_per_week: null, created_at: '2026-11-20T00:00:00+00:00', direction: 'higher',
  period: 'week', period_start: '2026-12-14', daily: [day('2026-12-14', 40, 'hit')], hits: undefined, current: 40, current_date: '2026-12-14',
  progress: 0.27, met: false, in_progress: true, ...over,
})

describe('add flow: active zone minutes kinds', () => {
  it('offers Weekly total / Days a week, and a days-a-week goal takes a daily target', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /active zone minutes/i }))
    expect(screen.getByRole('button', { name: 'Weekly total', pressed: true })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Every day' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Days a week' }))
    expect(screen.getByText(/daily target/i)).toBeInTheDocument()
    // Suggestions are daily figures: 15 / 20 / 30 minutes.
    expect(screen.getByRole('button', { name: '15m' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '30m' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '20m' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fewer days' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'active_zone_minutes', target: 20, days_per_week: 4 }) }),
      )
    })
  })

  it('disables the weekly total when you already have one', async () => {
    mockApi([azmWeekly()])
    renderGoals()
    await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    fireEvent.click(screen.getByRole('button', { name: /^active zone minutes\s*1 of 2 set$/i }))
    expect(screen.getByRole('button', { name: 'Weekly total' })).toBeDisabled()
    // It lands on the free kind.
    expect(screen.getByRole('button', { name: 'Days a week', pressed: true })).toBeInTheDocument()
  })
})

describe('add flow: a metric with both kinds set', () => {
  it('says "Both set", shows one note and opens on a metric with room', async () => {
    mockApi([azmWeekly(), azmDays()])
    renderGoals()
    await screen.findByRole('article', { name: 'Active zone minutes · weekly total' })
    fireEvent.click(screen.getByRole('button', { name: /^active zone minutes\s*both set$/i }))
    expect(screen.getByRole('button', { name: 'Weekly total' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Days a week' })).toBeDisabled()
    expect(screen.getAllByText(/You already have/)).toHaveLength(1)
    expect(screen.getByText('You already have both — edit them from their cards.')).toBeInTheDocument()
  })
})

describe('zone minutes days-a-week card', () => {
  it('uses the habit card with the daily target, and reads the daily series', async () => {
    const fetchMock = mockApi([azmDays(), azmWeekly()], {
      active_zone_minutes_total: [{ date: '2026-12-14', value: 30 }, { date: '2026-12-15', value: 10 }, { date: '2026-12-16', value: 25 }],
    })
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Active zone minutes · 5 days a week' })
    expect(within(card).getByText('2/5')).toBeInTheDocument()
    expect(within(card).getByText(/^This week:/)).toHaveTextContent('This week: 2 of 5 days so far · last week missed (4 of 5)')
    expect(within(card).getByText(/^target/)).toHaveTextContent('target 20m · 5 days a week')
    expect(within(card).getByRole('button', { name: 'Last weeks' })).toBeInTheDocument()
    // RD-02: this week, Monday to Sunday.
    expect(within(card).getByRole('group', { name: /^This week: goal met on 2 of 3 days/ })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Active zone minutes · weekly total' })).toBeInTheDocument()
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('metric=active_zone_minutes_total'))).toBe(true)
  })

  it('edits the daily target and N with numbers only', async () => {
    const fetchMock = mockApi([azmDays()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit active zone minutes/i }))
    const card = screen.getByRole('article', { name: 'Active zone minutes · 5 days a week' })
    expect(within(card).queryByRole('button', { name: 'Weekly total' })).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Fewer days' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/4', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ target: 20, days_per_week: 4 }) }))
    })
  })
})
