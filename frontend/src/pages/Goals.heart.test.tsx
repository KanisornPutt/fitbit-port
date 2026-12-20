/* Heart load · weekly goal (D-C7): "Follow my target" by default, or a number. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Goals } from './Goals'

type Json = Record<string, unknown>

function mockApi(goals: Json[]) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/goals') && init?.method === 'POST') return { ok: true, json: async () => ({ id: 99, ...JSON.parse(String(init.body)) }) }
    if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals, results: [] }) }
    if (url.startsWith('/api/trends')) return { ok: true, json: async () => ({ metric: '', points: [], latest: null, avg_7d: null, avg_28d: null }) }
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

const posted = (m: ReturnType<typeof mockApi>) => m.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init!.body)))

describe('add flow: heart load', () => {
  it('follows your target by default: no number to type, and it posts follow_target', async () => {
    const m = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /heart load · weekly/i }))
    expect(screen.getByRole('button', { name: 'Follow my target', pressed: true })).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.getByText(/your average week over the previous 4 weeks/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add goal' }))
    await waitFor(() => expect(posted(m)).toEqual([{ metric: 'heart_load', follow_target: true }]))
  })

  it('"A number" shows the target field and posts the number', async () => {
    const m = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /heart load · weekly/i }))
    fireEvent.click(screen.getByRole('button', { name: 'A number' }))
    const input = screen.getByRole('spinbutton')
    expect(screen.getByText(/weekly target \(load \/ week\)/i)).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '450' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add goal' }))
    await waitFor(() => expect(posted(m)).toEqual([{ metric: 'heart_load', target: 450 }]))
  })
})

describe('heart-load goal card', () => {
  it('says it follows your weekly target and can only be deleted, not edited to a number', async () => {
    mockApi([
      {
        id: 7, metric: 'heart_load', kind: 'weekly_total', target: 410, follow_target: true, days_per_week: null, created_at: '2026-12-01T00:00:00+00:00', direction: 'higher',
        period: 'week', period_start: '2026-12-14',
        daily: [{ date: '2026-12-14', value: 60 }, { date: '2026-12-15', value: 80 }, { date: '2026-12-16', value: null }, { date: '2026-12-17', value: null }, { date: '2026-12-18', value: null }, { date: '2026-12-19', value: null }, { date: '2026-12-20', value: null }],
        current: 140, current_date: '2026-12-15', progress: 0.34, met: false, in_progress: true,
      },
    ])
    renderGoals()
    expect(await screen.findByText(/follows your weekly target/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Heart load · weekly/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit .* goal/i })).toBeNull()
    expect(screen.getByRole('button', { name: /delete .* goal/i })).toBeInTheDocument()
  })
})
