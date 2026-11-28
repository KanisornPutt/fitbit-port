import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Goals } from './Goals'

function renderGoals() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <Goals />
    </QueryClientProvider>,
  )
}

describe('Goals', () => {
  it('shows an empty state when there are no goals yet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ goals: [] }) }),
    )

    renderGoals()

    expect(await screen.findByText(/no goals yet/i)).toBeInTheDocument()
  })

  it('renders a goal card with its current value and target', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          goals: [
            { id: 1, metric: 'steps', target: 10000, created_at: '2026-11-20T00:00:00+00:00', current: 8000, progress: 0.8 },
          ],
        }),
      }),
    )

    renderGoals()

    expect(await screen.findByText('8000')).toBeInTheDocument()
    expect(screen.getByText('/ 10000')).toBeInTheDocument()
    expect(screen.getByText('80%')).toBeInTheDocument()
  })

  it('shows a no-data hint for a goal with no synced metric history', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          goals: [
            { id: 2, metric: 'heart_rate_variability_ms', target: 50, created_at: '2026-11-20T00:00:00+00:00', current: null, progress: null },
          ],
        }),
      }),
    )

    renderGoals()

    expect(await screen.findByText(/no synced data yet/i)).toBeInTheDocument()
  })

  it('submits a new goal from the form', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ goals: [] }) })
    vi.stubGlobal('fetch', fetchMock)

    renderGoals()

    fireEvent.change(screen.getByLabelText(/target/i), { target: { value: '5000' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"target":5000'),
        }),
      )
    })
  })
})
