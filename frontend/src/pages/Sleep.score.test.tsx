/* Backlog 33: the score beside the picked night's date, and the calendar's Hours / Score switch. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Sleep } from './Sleep'

const session = (day: string, score: number | null) => ({
  id: day,
  start_time: `${day}T00:00:00+07:00`,
  end_time: `${day}T07:00:00+07:00`,
  type: 'STAGES',
  night_date: day,
  duration_minutes: 420,
  asleep_minutes: 400,
  stage_minutes: { LIGHT: 400 },
  segments: [],
  time_to_bed: `${day}T00:00:00+07:00`,
  time_in_bed_minutes: 420,
  interruptions: { count: 0, duration_minutes: 0 },
  full_awakenings: { count: 0, duration_minutes: 0 },
  quality:
    score === null
      ? null
      : { score, band: score >= 85 ? 'Great' : 'Fair', age_group: 'adult', age_group_source: 'default', parts: [], most_lost: [], bedtime_offset_minutes: null, bedtime_note: null, measures: [] },
})

function renderSleep() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        sessions: [session('2026-12-10', 88), session('2026-12-09', 64), session('2026-12-08', null)],
        avg_asleep_minutes_7d: 400, avg_asleep_minutes_28d: 400, sleep_debt_minutes_7d: 0,
        bedtime_consistency_stddev_minutes_7d: null, wake_time_consistency_stddev_minutes_7d: null,
        quality_7d: null, goal_minutes_per_night: 420, nights_counted_7d: 3, nights_counted_28d: 3,
        window_7d: { start: '2026-12-05', end: '2026-12-11' }, window_28d: { start: '2026-11-14', end: '2026-12-11' },
      }),
    })),
  )
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Sleep />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const cell = (label: RegExp) => within(screen.getByRole('group', { name: /sleep calendar/ })).getByRole('button', { name: label })

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T09:00:00') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Sleep score by the calendar', () => {
  it('opens on Score: the number in the cell, score and band in its label', async () => {
    renderSleep()
    expect(await screen.findByRole('button', { name: 'Score' })).toHaveAttribute('aria-pressed', 'true')
    const c = cell(/Dec 10.*sleep score 88, Great/)
    expect(c.querySelector('[data-score]')).toHaveTextContent('88')
    expect(screen.getByText(/Fair 60–69/)).toBeInTheDocument()
  })

  it('a night without a score keeps its usual cell', async () => {
    renderSleep()
    await screen.findByRole('button', { name: 'Score' })
    const c = cell(/Dec 8/)
    expect(c.querySelector('[data-score]')).toBeNull()
    expect(c).toHaveTextContent('-20m')
  })

  it('Hours brings the bars back and is remembered', async () => {
    const first = renderSleep()
    fireEvent.click(await screen.findByRole('button', { name: 'Hours' }))
    expect(cell(/Dec 10/).querySelector('[data-score]')).toBeNull()
    expect(screen.getByText(/bar = share of/)).toBeInTheDocument()
    first.unmount()
    renderSleep()
    expect(await screen.findByRole('button', { name: 'Hours' })).toHaveAttribute('aria-pressed', 'true')
  })

  it("shows the picked night's score beside its date, and nothing without a score", async () => {
    renderSleep()
    await screen.findByRole('button', { name: 'Score' })
    expect(screen.getByTestId('night-score')).toHaveTextContent(/88\s*Great/)
    fireEvent.click(cell(/Dec 9/))
    expect(await screen.findByText('Fair', { selector: '[data-testid=night-score] span' })).toBeInTheDocument()
    fireEvent.click(cell(/Dec 8/))
    await vi.waitFor(() => expect(screen.queryByTestId('night-score')).not.toBeInTheDocument())
  })
})
