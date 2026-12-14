import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Goals } from './Goals'

const goal = (id: number, metric: string, target: number) => ({
  id, metric, target, created_at: `2026-11-0${id}T00:00:00+00:00`,
  current: null, current_date: null, direction: 'higher', progress: null, met: null, in_progress: false,
})
const GOALS = [goal(1, 'steps', 10000), goal(2, 'active_energy_kcal', 500), goal(3, 'total_calories_kcal', 2300)]

function mockApi(putOk: boolean) {
  let order = GOALS
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/goals/order') {
      if (!putOk) return { ok: false, status: 500, json: async () => ({}) }
      const ids: number[] = JSON.parse(String(init?.body)).ids
      order = ids.map((id) => GOALS.find((g) => g.id === id)!)
      return { ok: true, json: async () => ({ goals: order }) }
    }
    if (url.startsWith('/api/goals/series')) return { ok: true, json: async () => ({ metric: 'x', points: [], latest: null, avg_7d: null, avg_28d: null }) }
    if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals: order }) }
    if (url.startsWith('/api/trends')) return { ok: true, json: async () => ({ metric: 'x', points: [], latest: null, avg_7d: null, avg_28d: null }) }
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

const titles = () => screen.getAllByRole('article').map((a) => within(a).getByRole('heading', { level: 2 }).textContent)

afterEach(() => vi.unstubAllGlobals())

describe('Goals reorder', () => {
  it('has no "up" on the first card and no "down" on the last', async () => {
    mockApi(true)
    renderGoals()
    await screen.findAllByRole('article')
    expect(screen.queryByRole('button', { name: /^Move Steps · every day up$/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Move Steps · every day down$/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Move Total calories · every day up$/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Move Total calories · every day down$/ })).toBeNull()
  })

  it('moves a goal down, saves the full order and keeps focus on the moved control', async () => {
    const fetchMock = mockApi(true)
    renderGoals()
    await screen.findAllByRole('article')
    const before = titles()
    fireEvent.click(screen.getByRole('button', { name: /^Move Steps · every day down$/ }))
    await waitFor(() => expect(titles()[1]).toBe(before[0]))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Move Steps · every day down$/ }))
    await waitFor(() => {
      const put = fetchMock.mock.calls.find((c) => c[0] === '/api/goals/order')
      expect(put?.[1]?.method).toBe('PUT')
      expect(JSON.parse(String(put?.[1]?.body))).toEqual({ ids: [2, 1, 3] })
    })
  })

  it('rolls back and says so when saving fails', async () => {
    mockApi(false)
    renderGoals()
    await screen.findAllByRole('article')
    const before = titles()
    fireEvent.click(screen.getByRole('button', { name: /^Move Steps · every day down$/ }))
    expect(await screen.findByText(/couldn't save the new order/i)).toBeTruthy()
    await waitFor(() => expect(titles()).toEqual(before))
  })
})
