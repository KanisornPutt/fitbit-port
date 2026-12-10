import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../checkin/testUtils'
import type { GoalFull } from '../goals/goalApi'
import { GoalsStrip } from './GoalsStrip'

const goal = (over: Partial<GoalFull> & { id: number; metric: string }): GoalFull => ({
  target: 8000,
  created_at: '2026-11-01T00:00:00',
  current: null,
  current_date: null,
  direction: 'higher',
  progress: null,
  met: null,
  in_progress: false,
  ...over,
})

function mockGoals(goals: GoalFull[]) {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ goals }) })))
}
const renderStrip = () => renderWithProviders(<GoalsStrip />)

afterEach(() => vi.unstubAllGlobals())

describe('Goals strip', () => {
  it('shows one tile per set goal, with the Goals page progress and wording', async () => {
    mockGoals([
      goal({ id: 1, metric: 'steps', target: 8000, current: 819, current_date: '2026-12-10', progress: 0.1, in_progress: true }),
      goal({ id: 2, metric: 'sleep_minutes_per_night', target: 420, current: 472, current_date: '2026-12-10', progress: 1, met: true }),
      goal({
        id: 3,
        metric: 'active_zone_minutes',
        target: 210,
        current: 158,
        current_date: '2026-12-10',
        progress: 0.75,
        period: 'week',
        daily: [{ date: '2026-12-07', value: 158 }],
      }),
    ])
    renderStrip()
    expect(await screen.findByText('Steps')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('progressbar', { name: 'Steps progress' })).toHaveAttribute('aria-valuenow', '10')
    expect(screen.getByRole('progressbar', { name: 'Sleep progress' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByRole('progressbar', { name: 'Active zone minutes progress' })).toHaveAttribute('aria-valuenow', '75')
    expect(screen.getByText('In progress')).toBeInTheDocument()
    expect(screen.getByText('Goal met')).toBeInTheDocument()
    expect(screen.getByText('7h 52m')).toBeInTheDocument()
    expect(screen.getByText('52m to go')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All goals' })).toHaveAttribute('href', '/goals')
  })

  it('only shows goals that are set', async () => {
    mockGoals([goal({ id: 1, metric: 'steps', current: 9000, progress: 1, met: true })])
    renderStrip()
    expect(await screen.findByText('Steps')).toBeInTheDocument()
    expect(screen.queryByText('Sleep')).not.toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('is hidden when there are no goals', async () => {
    mockGoals([])
    const { container } = renderStrip()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: "Today's goals" })).not.toBeInTheDocument()
    expect(container.querySelector('section')).toBeNull()
  })

  it('shows "No data yet" for a goal without a value', async () => {
    mockGoals([goal({ id: 1, metric: 'steps' })])
    renderStrip()
    expect(await screen.findByText('No data yet')).toBeInTheDocument()
  })
})
