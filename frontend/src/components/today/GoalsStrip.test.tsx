import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../checkin/testUtils'
import type { GoalFull } from '../goals/goalApi'
import { formatTimeOfDay } from '../goals/goalMeta'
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
    expect(await screen.findByText('Steps · every day')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('progressbar', { name: 'Steps · every day progress' })).toHaveAttribute('aria-valuenow', '10')
    expect(screen.getByRole('progressbar', { name: 'Sleep · every day progress' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByRole('progressbar', { name: 'Active zone minutes · weekly total progress' })).toHaveAttribute('aria-valuenow', '75')
    expect(screen.getByText('In progress')).toBeInTheDocument()
    expect(screen.getByText('Goal met')).toBeInTheDocument()
    expect(screen.getByText('7h 52m')).toBeInTheDocument()
    expect(screen.getByText('52m to go')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All goals' })).toHaveAttribute('href', '/goals')
  })

  it('only shows goals that are set', async () => {
    mockGoals([goal({ id: 1, metric: 'steps', current: 9000, progress: 1, met: true })])
    renderStrip()
    expect(await screen.findByText('Steps · every day')).toBeInTheDocument()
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

describe('Goals strip with habit goals', () => {
  it('shows nights hit out of nights needed for time goals and days for days-a-week goals', async () => {
    const week = { period: 'week' as const, daily: null }
    mockGoals([
      goal({ id: 1, metric: 'bedtime', target: 1380, direction: 'lower', needed: 5, hits: 3, met: false, in_progress: true, current: 1370, current_date: '2026-12-16', progress: 0.6, days_per_week: 5, ...week }),
      goal({ id: 2, metric: 'wake_time', target: 420, direction: 'lower', needed: 4, hits: 4, met: true, in_progress: false, current: 400, current_date: '2026-12-16', progress: 1, days_per_week: 4, ...week }),
      goal({ id: 3, metric: 'steps', target: 8000, needed: 5, hits: 2, met: false, in_progress: true, current: 1200, current_date: '2026-12-17', progress: 0.4, days_per_week: 5, period: 'week', daily: [] }),
    ])
    renderStrip()
    const items = await screen.findAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('Bedtime')
    expect(items[0]).toHaveTextContent(formatTimeOfDay(1370))
    expect(items[0]).toHaveTextContent(`bed by ${formatTimeOfDay(1380)} · 3/5 nights`)
    expect(within(items[0]).getByText('In progress')).toBeInTheDocument()
    expect(within(items[0]).getByRole('progressbar', { name: 'Bedtime · 5 nights a week progress' })).toHaveAttribute('aria-valuenow', '60')
    expect(items[1]).toHaveTextContent(`up by ${formatTimeOfDay(420)} · 4/4 nights`)
    // Earlier is better for a time goal, but "lower is better" would read oddly next to a clock time.
    expect(items[0]).not.toHaveTextContent('lower is better')
    expect(items[1]).not.toHaveTextContent('lower is better')
    expect(within(items[1]).getByText('Goal met')).toBeInTheDocument()
    expect(items[2]).toHaveTextContent('1,200')
    expect(items[2]).toHaveTextContent('of 8,000 steps · 2/5 days')
  })
})

describe('Goals strip with two goals of one metric', () => {
  it('shows a tile for each, told apart by the kind', async () => {
    mockGoals([
      goal({ id: 1, metric: 'steps', target: 8000, kind: 'every_day', days_per_week: null, current: 5000, progress: 0.6, in_progress: true }),
      goal({ id: 2, metric: 'steps', target: 10000, kind: 'days_a_week', days_per_week: 5, period: 'week', hits: 2, needed: 5, current: 5000, progress: 0.5, in_progress: true }),
    ])
    renderStrip()
    expect(await screen.findByText('Steps · every day')).toBeInTheDocument()
    expect(screen.getByText('Steps · 5 days a week')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('progressbar', { name: 'Steps · 5 days a week progress' })).toBeInTheDocument()
  })
})
