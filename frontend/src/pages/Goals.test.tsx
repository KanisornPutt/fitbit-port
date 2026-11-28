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

function renderGoalsWithContainer() {
  const client = new QueryClient()
  return render(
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

  it('marks today\'s accumulating value as in progress, without a met colour', async () => {
    // Backlog C3: at 1:30 AM "6%" read as a final failure.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          goals: [
            {
              id: 3, metric: 'steps', target: 8000, created_at: '2026-11-20T00:00:00+00:00',
              current: 467, current_date: '2026-11-29', direction: 'higher', progress: 0.058, met: false, in_progress: true,
            },
          ],
        }),
      }),
    )

    const { container } = renderGoalsWithContainer()

    expect(await screen.findByText(/today so far/i)).toBeInTheDocument()
    const strokes = Array.from(container.querySelectorAll('circle')).map((c) => c.getAttribute('stroke'))
    expect(strokes).not.toContain('var(--color-status-green)')
    expect(strokes).not.toContain('var(--color-status-red)')
  })

  it('uses the backend\'s direction-aware met for a lower-is-better goal', async () => {
    // Backlog C7: RHR 55 vs target 60 is met (lower is better).
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          goals: [
            {
              id: 4, metric: 'resting_heart_rate_bpm', target: 60, created_at: '2026-11-20T00:00:00+00:00',
              current: 55, current_date: '2026-11-28', direction: 'lower', progress: 1, met: true, in_progress: false,
            },
          ],
        }),
      }),
    )

    const { container } = renderGoalsWithContainer()

    expect(await screen.findByText(/lower is better/i)).toBeInTheDocument()
    const strokes = Array.from(container.querySelectorAll('circle')).map((c) => c.getAttribute('stroke'))
    expect(strokes).toContain('var(--color-status-green)')
  })
})
