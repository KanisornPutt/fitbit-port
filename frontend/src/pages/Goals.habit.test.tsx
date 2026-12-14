/* Habit goals (RG-07..RG-10, RG-12): bedtime and wake-time goals, "days a week" on daily goals,
   the results tiles and the sleep card's time in bed and levers line. The API is mocked to the
   shapes in the habit-goals contract. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatTimeOfDay } from '../components/goals/goalMeta'
import { localDateKey } from '../lib/dates'
import { Goals } from './Goals'

type Json = Record<string, unknown>

const RESULTS = [
  { key: 'sleep_score', label: 'Sleep score', unit: '', better: 'higher', this_week: 82, last_week: 79, usual_low: 67, usual_high: 89, word: 'better' },
  { key: 'resting_heart_rate', label: 'Resting heart rate', unit: 'bpm', better: 'lower', this_week: 58, last_week: 58, usual_low: 55, usual_high: 61, word: 'steady' },
  { key: 'hrv', label: 'HRV', unit: 'ms', better: 'higher', this_week: null, last_week: 64, usual_low: null, usual_high: null, word: null },
]

function mockApi(goals: Json[], opts: { results?: Json[]; series?: Record<string, Json[]> } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/goals/') && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
      return { ok: true, status: 200, json: async () => ({}) }
    }
    if (url.startsWith('/api/goals/series')) {
      const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
      const points = opts.series?.[metric] ?? []
      return { ok: true, json: async () => ({ metric, points, latest: null, avg_7d: null, avg_28d: 30 }) }
    }
    if (url.startsWith('/api/goals') && init?.method === 'POST') {
      return { ok: true, json: async () => ({ id: 99, ...JSON.parse(String(init.body)) }) }
    }
    if (url.startsWith('/api/goals')) return { ok: true, json: async () => ({ goals, results: opts.results ?? RESULTS }) }
    if (url.startsWith('/api/trends')) {
      const metric = new URL(url, 'http://x').searchParams.get('metric') ?? ''
      const points = opts.series?.[metric] ?? []
      return { ok: true, json: async () => ({ metric, points, latest: null, avg_7d: null, avg_28d: 8400 }) }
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

afterEach(() => vi.unstubAllGlobals())

const night = (date: string, time: string | null, asleep: string | null, status: string) => ({ date, time, asleep_time: asleep, status })
const THIS_WEEK = [
  night('2026-12-14', '22:52', '23:10', 'hit'),
  night('2026-12-15', '23:40', '23:55', 'miss'),
  night('2026-12-16', '22:30', '22:45', 'hit'),
  night('2026-12-17', null, null, 'no_data'),
  night('2026-12-18', null, null, 'to_come'),
  night('2026-12-19', null, null, 'to_come'),
  night('2026-12-20', null, null, 'to_come'),
]
const LAST_WEEK = ['07', '08', '09', '10', '11', '12', '13'].map((d) => night(`2026-12-${d}`, '22:45', '23:00', 'hit'))
const pastWeek = (start: string, hits: number, met: boolean | null) => ({
  start,
  end: start.replace(/\d\d$/, (d) => String(Number(d) + 6).padStart(2, '0')),
  nights: LAST_WEEK,
  hits,
  needed: 5,
  met,
})
const PAST = [pastWeek('2026-11-23', 3, false), pastWeek('2026-11-30', 5, true), pastWeek('2026-12-07', 5, true)]

const bedGoal = (over: Json = {}) => ({
  id: 7, metric: 'bedtime', target: 1380, days_per_week: 5, created_at: '2026-11-20T00:00:00+00:00', direction: 'lower',
  period: 'week', period_start: '2026-12-14', nights: THIS_WEEK, recent: [...LAST_WEEK, ...THIS_WEEK], hits: 2, needed: 5,
  met: false, in_progress: true, current: 1350, current_date: '2026-12-16', progress: 0.4, past_weeks: PAST, daily: null,
  ...over,
})
const wakeGoal = (over: Json = {}) => ({
  ...bedGoal(), id: 8, metric: 'wake_time', target: 420, current: 405,
  nights: THIS_WEEK.map((n) => ({ ...n, asleep_time: null })),
  recent: [...LAST_WEEK, ...THIS_WEEK].map((n) => ({ ...n, asleep_time: null })),
  ...over,
})
const day = (date: string, value: number | null, status: string) => ({ date, value, status })
const stepsWeekly = (over: Json = {}) => ({
  id: 1, metric: 'steps', target: 8000, days_per_week: 5, created_at: '2026-11-20T00:00:00+00:00', direction: 'higher',
  period: 'week', period_start: '2026-12-14',
  daily: [day('2026-12-14', 9000, 'hit'), day('2026-12-15', 4000, 'miss'), day('2026-12-16', 8500, 'hit'), day('2026-12-17', 1200, 'to_come'),
    day('2026-12-18', null, 'to_come'), day('2026-12-19', null, 'to_come'), day('2026-12-20', null, 'to_come')],
  hits: 2, needed: 5, met: false, in_progress: true, current: 1200, current_date: '2026-12-17', progress: 0.4,
  past_weeks: [{ start: '2026-12-07', end: '2026-12-13', daily: [day('2026-12-07', 9000, 'hit'), day('2026-12-08', 3000, 'miss')], hits: 4, needed: 5, met: false }],
  ...over,
})
const dailySteps = (over: Json = {}) => ({
  id: 1, metric: 'steps', target: 10000, days_per_week: null, created_at: '2026-11-20T00:00:00+00:00',
  current: 8000, current_date: '2026-12-16', direction: 'higher', progress: 0.8, met: false, in_progress: false, period: 'day', daily: null,
  ...over,
})

describe('add flow: time goals', () => {
  it('no longer offers resting heart rate or HRV, and offers Bedtime and Wake time', async () => {
    mockApi([])
    renderGoals()
    await screen.findByRole('button', { name: /^bedtime$/i })
    expect(screen.getByRole('button', { name: /^wake time$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /resting heart rate/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^hrv$/i })).toBeNull()
  })

  it('adds a bedtime goal from a suggested time and the nights stepper, sending minutes after midnight', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^bedtime$/i }))
    expect(screen.getByRole('button', { name: 'Every day', pressed: true })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Nights a week' }))
    expect(screen.getByRole('button', { name: formatTimeOfDay(1380), pressed: true })).toBeInTheDocument()
    expect(screen.getByText('5 nights a week')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: formatTimeOfDay(1410) }))
    fireEvent.click(screen.getByRole('button', { name: 'More nights' }))
    expect(screen.getByText('6 nights a week')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'bedtime', target: 1410, days_per_week: 6 }) }),
      )
    })
  })

  it('adds an every-day wake-time goal from the time input (RD-03): no nights stepper, no days_per_week', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^wake time$/i }))
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '06:45' } })
    expect(screen.queryByRole('button', { name: 'Fewer nights' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ body: JSON.stringify({ metric: 'wake_time', target: 405 }) }),
      )
    })
  })

  it('with a nights-a-week bedtime goal, the add form lands on Every day and disables the taken kind', async () => {
    mockApi([bedGoal()])
    renderGoals()
    await screen.findByRole('article', { name: /^Bedtime/ })
    fireEvent.click(screen.getByRole('button', { name: /^bedtime\s*1 of 2 set$/i }))
    expect(screen.getByRole('button', { name: 'Nights a week' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Every day', pressed: true })).toBeInTheDocument()
  })

  it('accepts midnight (00:00) and keeps the nights stepper between 1 and 7', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^bedtime$/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Nights a week' }))
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '00:00' } })
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Fewer nights' }))
    expect(screen.getByText('1 night a week')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fewer nights' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals', expect.objectContaining({ body: JSON.stringify({ metric: 'bedtime', target: 0, days_per_week: 1 }) }))
    })
  })

  it('refuses an empty time', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /^bedtime$/i }))
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    expect(await screen.findByText(/pick a time of day/i)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/goals', expect.objectContaining({ method: 'POST' }))
  })
})

describe('add flow: kind choice (RG-17)', () => {
  it('adds an every-day goal by default, with no days_per_week', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    const every = await screen.findByRole('button', { name: 'Every day' })
    expect(every).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('button', { name: 'More days' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '8,000' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals', expect.objectContaining({ method: 'POST', body: JSON.stringify({ metric: 'steps', target: 8000 }) }))
    })
  })

  it('adds a days-a-week goal with the stepper', async () => {
    const fetchMock = mockApi([])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: 'Days a week' }))
    expect(screen.getByText('5 days a week')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '8,000' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fewer days' }))
    fireEvent.click(screen.getByRole('button', { name: /add goal/i }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/goals',
        expect.objectContaining({ body: JSON.stringify({ metric: 'steps', target: 8000, days_per_week: 4 }) }),
      )
    })
  })
})

describe('edit flow', () => {
  it('has no kind control, and changes only the days with a number', async () => {
    const fetchMock = mockApi([stepsWeekly()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit steps/i }))
    const card = screen.getByRole('article', { name: 'Steps · 5 days a week' })
    expect(within(card).queryByRole('switch')).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Every day' })).toBeNull()
    expect(within(card).getAllByText('5 days a week').length).toBeGreaterThan(0)
    fireEvent.click(within(card).getByRole('button', { name: 'More days' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ target: 8000, days_per_week: 6 }) }))
    })
  })

  it('sends only the target when the days did not change, and never null', async () => {
    const fetchMock = mockApi([stepsWeekly()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit steps/i }))
    const card = screen.getByRole('article', { name: 'Steps · 5 days a week' })
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ target: 8000 }) }))
    })
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('null')
  })

  it('an every-day goal edits the target only: no stepper, no kind control', async () => {
    mockApi([dailySteps()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit steps/i }))
    const card = screen.getByRole('article', { name: 'Steps · every day' })
    expect(within(card).queryByRole('button', { name: 'More days' })).toBeNull()
    expect(within(card).queryByRole('switch')).toBeNull()
  })

  it('edits a bedtime goal: time and nights a week (no switch: time goals always count nights)', async () => {
    const fetchMock = mockApi([bedGoal()])
    renderGoals()
    fireEvent.click(await screen.findByRole('button', { name: /edit bedtime · 5 nights a week goal/i }))
    const card = screen.getByRole('article', { name: /^Bedtime/ })
    expect(within(card).queryByRole('switch')).toBeNull()
    expect(within(card).getByLabelText('Time')).toHaveValue('23:00')
    fireEvent.change(within(card).getByLabelText('Time'), { target: { value: '23:30' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Fewer nights' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/goals/7', expect.objectContaining({ body: JSON.stringify({ target: 1410, days_per_week: 4 }) }))
    })
  })
})

describe('time-goal card', () => {
  it('shows the ring, last night large, fell-asleep line, footer and the note for a bedtime goal', async () => {
    mockApi([bedGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime/ })
    expect(within(card).getByText(/judged on when you settle down/i)).toBeInTheDocument()
    expect(within(card).getByText('2/5')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: '2 of 5 nights this week' })).toBeInTheDocument()
    expect(within(card).getByText(formatTimeOfDay(22 * 60 + 30), { selector: 'div' })).toBeInTheDocument()
    expect(within(card).getByText(`fell asleep ${formatTimeOfDay(22 * 60 + 45)}`)).toBeInTheDocument()
    expect(within(card).getByText('In progress')).toBeInTheDocument()
    expect(within(card).getByText(/^This week:/)).toHaveTextContent('This week: 2 of 5 nights so far · last week met (5 of 5) · 2-week streak')
  })

  it('the page headline judges habit goals by the week, not "the latest day"', async () => {
    mockApi([bedGoal(), wakeGoal({ hits: 5, needed: 5, met: true, in_progress: false })])
    renderGoals()
    expect(await screen.findByText((_, el) => el?.textContent === '1 of 2 weekly goals met this week.' && el.children.length > 0)).toBeInTheDocument()
    expect(screen.getByText(/1 weekly goal still open this week\./)).toBeInTheDocument()
    expect(screen.queryByText(/still filling up today/)).not.toBeInTheDocument()
  })

  it('wake time shows "Up" and its note', async () => {
    mockApi([wakeGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Wake time/ })
    expect(within(card).getByText(/your final wake-up/i)).toBeInTheDocument()
    expect(within(card).getByText(/^Up · /)).toBeInTheDocument()
    expect(within(card).queryByText(/fell asleep/)).toBeNull()
  })

  it('chart: this week Monday to Sunday (RD-02), a tooltip per night, misses and no-data nights told apart', async () => {
    mockApi([bedGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime/ })
    const chart = within(card).getByRole('group', { name: /^This week: bedtime goal by .*met on 2 of 3 nights/ })
    const marks = within(chart).getAllByRole('img')
    expect(marks).toHaveLength(7)
    expect(within(chart).getAllByText('T')).toHaveLength(2) // weekday letters, M to S
    expect(marks.filter((m) => m.tabIndex === 0)).toHaveLength(1)
    fireEvent.mouseEnter(marks[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent(`Settled ${formatTimeOfDay(22 * 60 + 52)} · asleep ${formatTimeOfDay(23 * 60 + 10)}`)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Goal met')
    fireEvent.mouseLeave(marks[0])
    fireEvent.mouseEnter(marks[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Missed the goal')
    fireEvent.mouseLeave(marks[1])
    fireEvent.mouseEnter(marks[3])
    expect(screen.getByRole('tooltip')).toHaveTextContent('No data')
    fireEvent.mouseLeave(marks[3])
    fireEvent.mouseEnter(marks[4])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Still to come')
  })

  it('an every-day bedtime goal (RD-03): nights hit of the last 14, a 14-night chart, no week tabs', async () => {
    const recent = [...LAST_WEEK, ...THIS_WEEK]
    mockApi([bedGoal({ days_per_week: null, kind: 'every_day', period: 'day', period_start: null, nights: null, needed: undefined, past_weeks: undefined, recent, hits: 9, judged: 10, met: true, in_progress: false, current: 1350, current_date: '2026-12-16', progress: 0.9 })])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime · every day/ })
    expect(within(card).getByText('9/10')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: '9 of 10 judged nights in the last 14' })).toBeInTheDocument()
    expect(within(card).getByRole('group', { name: /^Last 14 nights: bedtime goal by .*met on 9 of 10 nights/ })).toBeInTheDocument()
    expect(within(card).getByText(/^Bed by/)).toHaveTextContent('every night')
    expect(within(card).getByText(/^Last 14 nights:/)).toHaveTextContent(/^Last 14 nights: met on 9 of 10 nights$/)
    expect(within(card).queryByRole('button', { name: 'Last weeks' })).toBeNull()
    expect(within(card).getByText('Met')).toBeInTheDocument()
  })

  it('wake-time tooltip says "Up" with the time', async () => {
    mockApi([wakeGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Wake time/ })
    fireEvent.mouseEnter(within(card).getAllByRole('img', { name: /Up / })[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent(`Up ${formatTimeOfDay(22 * 60 + 52)}`)
  })

  it('a met week says so, with a check on the pill; a missed past week reads "missed"', async () => {
    mockApi([bedGoal({ hits: 5, met: true, in_progress: false, progress: 1, past_weeks: [pastWeek('2026-12-07', 3, false)] })])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime/ })
    expect(within(card).getByText('Met')).toBeInTheDocument()
    expect(within(card).getByText(/^This week:/)).toHaveTextContent('This week: 5 of 5 nights, met · last week missed (3 of 5)')
    expect(within(card).queryByText(/streak/)).toBeInTheDocument() // this week met counts: a 1-week streak
  })

  it('shows "No data yet" for a goal with no nights', async () => {
    mockApi([bedGoal({ nights: THIS_WEEK.map((n) => night(n.date, null, null, 'no_data')), recent: LAST_WEEK.map((n) => night(n.date, null, null, 'no_data')), hits: 0, current: null, current_date: null, progress: 0, past_weeks: [] })])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime/ })
    expect(within(card).getByText('0/5')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Last weeks' })).toBeNull()
  })

  it('This week / Last weeks tabs: weeks-met bars, a streak of weeks, and a tapped week shows its nights', async () => {
    mockApi([bedGoal()])
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Bedtime/ })
    expect(within(card).getByRole('button', { name: 'This week', pressed: true })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Last weeks' }))
    const weeks = within(card).getByTestId('habit-weeks')
    expect(weeks).toHaveTextContent('Met in 2 of the last 3 weeks')
    expect(weeks).toHaveTextContent('2-week streak')
    const lastWeek = within(card).getByRole('button', { name: /^Week of Dec 7: 5 of 5 nights, met/ })
    expect(lastWeek).toHaveAttribute('aria-pressed', 'true')
    expect(within(card).getByRole('group', { name: /^The week of Dec 7: bedtime goal/ })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: /^Week of Nov 23: 3 of 5 nights, not met/ }))
    expect(within(card).getByRole('group', { name: /^The week of Nov 23: bedtime goal/ })).toBeInTheDocument()
    expect(within(card).getByText(/^Week of Nov 23:/)).toHaveTextContent('Week of Nov 23: 3 of 5 nights · not met')
    expect(within(card).getByText('3/5')).toBeInTheDocument()
    // The current week's bar goes back to the This week tab.
    fireEvent.click(within(card).getByRole('button', { name: /^This week so far/ }))
    expect(within(card).getByRole('button', { name: 'This week', pressed: true })).toBeInTheDocument()
  })
})

describe('days-a-week daily goal card', () => {
  it('uses the ring and footer above the existing bar chart', async () => {
    const points = [{ date: '2026-12-14', value: 9000 }, { date: '2026-12-15', value: 4000 }, { date: '2026-12-16', value: 8500 }]
    mockApi([stepsWeekly()], { series: { steps: points } })
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Steps · 5 days a week' })
    expect(within(card).getByText('2/5')).toBeInTheDocument()
    expect(within(card).getByText(/^This week:/)).toHaveTextContent('This week: 2 of 5 days so far · last week missed (4 of 5)')
    expect(within(card).getByText('1,200')).toBeInTheDocument()
    expect(within(card).getByRole('group', { name: /^This week: goal met on 2 of 3 days/ })).toBeInTheDocument()
    expect(within(card).getByText(/^target/)).toHaveTextContent('5 days a week')
    expect(within(card).queryByText(/pace/)).toBeNull()
  })

  it('the Last weeks tab opens a past week with its days', async () => {
    mockApi([stepsWeekly()])
    renderGoals()
    const card = await screen.findByRole('article', { name: 'Steps · 5 days a week' })
    fireEvent.click(within(card).getByRole('button', { name: 'Last weeks' }))
    expect(within(card).getByRole('group', { name: /^The week of Dec 7: goal met on 1 of 2 days/ })).toBeInTheDocument()
    expect(within(card).getByText(/^Week of Dec 7:/)).toHaveTextContent('4 of 5 days · not met')
  })
})

describe('Results (RG-09)', () => {
  it('shows three neutral tiles under the goals with the note, this week, word and usual range', async () => {
    mockApi([dailySteps()])
    renderGoals()
    const section = (await screen.findByRole('heading', { name: 'Results' })).closest('section') as HTMLElement
    expect(within(section).getByText("These follow from your habits. They aren't goals, so they aren't scored.")).toBeInTheDocument()
    const tiles = within(section).getAllByRole('listitem')
    expect(tiles).toHaveLength(3)
    expect(tiles[0]).toHaveTextContent('Sleep score')
    expect(tiles[0]).toHaveTextContent('82')
    expect(tiles[0]).toHaveTextContent('better')
    expect(tiles[0]).toHaveTextContent('Last week 79 · usual 67–89')
    expect(tiles[1]).toHaveTextContent('58 bpm')
    expect(tiles[1]).toHaveTextContent('steady')
    expect(tiles[1]).toHaveTextContent('Last week 58 bpm · usual 55–61 bpm')
    // No edit, delete or reorder controls in the section, and it isn't a goal card.
    expect(within(section).queryAllByRole('button')).toHaveLength(0)
    expect(within(section).queryByRole('article')).toBeNull()
  })

  it('says "No data this week" when a figure has no average', async () => {
    mockApi([dailySteps()])
    renderGoals()
    const hrv = (await screen.findAllByRole('listitem')).find((li) => li.textContent?.includes('HRV')) as HTMLElement
    expect(hrv).toHaveTextContent('No data this week')
    expect(hrv).toHaveTextContent('Last week 64 ms')
    expect(hrv).not.toHaveTextContent('usual')
  })

  it('is not shown with no goals, or when the backend sends no results', async () => {
    mockApi([], { results: [] })
    renderGoals()
    await screen.findByText(/no goals yet/i)
    expect(screen.queryByRole('heading', { name: 'Results' })).toBeNull()
  })
})

function daysBack(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return localDateKey(d)
}

const sleepGoal = (over: Json = {}) => ({
  id: 5, metric: 'sleep_minutes_per_night', target: 420, days_per_week: null, created_at: '2026-11-20T00:00:00+00:00',
  current: 363, current_date: daysBack(1), direction: 'higher', progress: 0.86, met: false, in_progress: false, period: 'day', daily: null,
  ...over,
})
const SLEEP_POINTS = [
  { date: daysBack(2), value: 450, in_bed_minutes: 480 },
  { date: daysBack(1), value: 363, in_bed_minutes: 391 },
]

describe('sleep card (RG-10)', () => {
  it('shows time in bed next to time asleep, in the latest-night line and the chart tooltip', async () => {
    mockApi([sleepGoal()], { series: { sleep_minutes_per_night: SLEEP_POINTS } })
    renderGoals()
    const card = await screen.findByRole('article', { name: /^Sleep/ })
    expect(await within(card).findByText('6h 3m asleep · 6h 31m in bed')).toBeInTheDocument()
    const chart = await within(card).findByRole('group', { name: /Last 14 days/ })
    const bars = within(chart).getAllByRole('img')
    fireEvent.mouseEnter(bars[bars.length - 2])
    expect(screen.getByRole('tooltip')).toHaveTextContent('6h 3m asleep')
    expect(screen.getByRole('tooltip')).toHaveTextContent('6h 31m in bed')
    // Judging stays on time asleep: 6h 3m is short of 7h.
    expect(within(card).getByText('57m to go')).toBeInTheDocument()
    expect(within(card).getByText('In bed')).toBeInTheDocument()
  })

  it('shows no levers line without a bed or wake goal', async () => {
    mockApi([sleepGoal()], { series: { sleep_minutes_per_night: SLEEP_POINTS } })
    renderGoals()
    await screen.findByRole('article', { name: /^Sleep/ })
    expect(screen.queryByText(/your lever/i)).toBeNull()
  })

  it('says "Your lever:" with one goal', async () => {
    mockApi([sleepGoal(), bedGoal()], { series: { sleep_minutes_per_night: SLEEP_POINTS } })
    renderGoals()
    expect(await screen.findByText(`Your lever: bed by ${formatTimeOfDay(1380)}`)).toBeInTheDocument()
  })

  it('says "Your levers:" with a bed and a wake goal', async () => {
    mockApi([sleepGoal(), bedGoal(), wakeGoal()], { series: { sleep_minutes_per_night: SLEEP_POINTS } })
    renderGoals()
    expect(await screen.findByText(`Your levers: bed by ${formatTimeOfDay(1380)}, up by ${formatTimeOfDay(420)}`)).toBeInTheDocument()
  })
})

describe('the Goals page with habit goals', () => {
  it('counts weeks met as the streak in the headline text', async () => {
    mockApi([bedGoal()])
    renderGoals()
    expect(await screen.findByText(/best run going is a 2-week bedtime streak/i)).toBeInTheDocument()
  })

  it('does not ask the backend for a series for time goals', async () => {
    const fetchMock = mockApi([bedGoal()])
    renderGoals()
    await screen.findByRole('article', { name: /^Bedtime/ })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('metric=bedtime'))).toBe(false)
  })
})
