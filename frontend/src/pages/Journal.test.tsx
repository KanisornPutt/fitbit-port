import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { entry, mockJournalApi, renderWithProviders } from '../components/checkin/testUtils'
import { Journal } from './Journal'

const entries = [
  entry({ date: '2026-11-24', felt_rating: 2, mood_tags: ['stressed', 'tired'], factors: ['work'], caffeine: true, stress: true, note: 'Deadline moved up.' }),
  entry({ date: '2026-11-25', felt_rating: 4, factors: ['work', 'sleep'] }),
  entry({ date: '2026-11-26', felt_rating: 4, mood_tags: ['calm'], factors: ['work'], gym: true }),
  entry({ date: '2026-11-27', felt_rating: 5, mood_tags: ['happy', 'calm', 'grateful', 'proud'], factors: ['friends'], note: 'Climbing with friends.' }),
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 30, 12))
  HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
})

describe('Journal page', () => {
  it('opens with a masthead and a story built from the week', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    expect(screen.getByText('Field notes · Journal')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Mostly mildly pleasant this week — work came up three times')
    expect(screen.getByText('4 of 7 days logged')).toBeInTheDocument()
    expect(screen.getByText('Today not logged yet')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Log today' }).length).toBeGreaterThan(0)
  })

  it('draws the weekly mood chart with the five named levels in its description', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    await screen.findByRole('heading', { level: 1 })
    const chart = await screen.findByRole('group', { name: /Tue, Nov 24: Mildly unpleasant/ })
    const label = chart.getAttribute('aria-label')!
    expect(label).toContain('Tue, Nov 24: Mildly unpleasant')
    expect(label).toContain('Fri, Nov 27: Pleasant')
    expect(label).toContain('Mon, Nov 30: not logged')
  })

  it('shows a legend that tells selected and today apart, and the five levels', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    await screen.findByRole('heading', { level: 1 })
    const legend = (await screen.findByText('Selected')).closest('ul')!
    for (const l of ['Unpleasant', 'Mildly unpleasant', 'Neutral', 'Mildly pleasant', 'Pleasant', 'Today', 'Selected']) {
      expect(within(legend).getByText(l)).toBeInTheDocument()
    }
  })

  it('has no date input: the calendar is the only date source', async () => {
    mockJournalApi({ entries })
    const { container } = renderWithProviders(<Journal />)
    await screen.findByRole('heading', { level: 1 })
    expect(container.querySelector('input[type="date"]')).toBeNull()
  })

  it('labels each calendar day with its mood, or "not logged"', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    expect(await screen.findByRole('button', { name: 'Fri, Nov 27: Pleasant' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sat, Nov 28: not logged' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mon, Nov 30, today: not logged' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('reads the selected day: mood, feelings, factors, habits, note', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    fireEvent.click(await screen.findByRole('button', { name: 'Tue, Nov 24: Mildly unpleasant' }))
    const view = await screen.findByRole('article', { name: 'Journal for Tue, Nov 24' })
    await waitFor(() => expect(within(view).getByText('Mildly unpleasant')).toBeInTheDocument())
    expect(within(view).getByText('2 of 5 overall')).toBeInTheDocument()
    expect(within(view).getByText('Stressed')).toBeInTheDocument()
    expect(within(view).getByText('Tired')).toBeInTheDocument()
    expect(within(view).getByText('Work')).toBeInTheDocument()
    expect(within(view).getByText('Caffeine')).toBeInTheDocument()
    expect(within(view).getByText('Stress')).toBeInTheDocument()
    expect(within(view).getByText('Deadline moved up.')).toBeInTheDocument()
    expect(within(view).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })

  it('offers "Log this day" on an empty past day and "Log today" on today', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    const view = await screen.findByRole('article', { name: 'Journal for Mon, Nov 30' })
    expect(await within(view).findByText(/Nothing logged yet today/)).toBeInTheDocument()
    expect(within(view).getByRole('button', { name: 'Log today' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sat, Nov 28: not logged' }))
    const past = await screen.findByRole('article', { name: 'Journal for Sat, Nov 28' })
    expect(within(past).getByText('Nothing was logged for this day.')).toBeInTheDocument()
    expect(within(past).getByRole('button', { name: 'Log this day' })).toBeInTheDocument()
  })

  it('does not let you select a future day', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('button', { name: /Dec 1/ })).not.toBeInTheDocument()
  })

  it('Edit opens the shared check-in for that day, filled in; saving posts that date', async () => {
    const { posts } = mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    fireEvent.click(await screen.findByRole('button', { name: 'Fri, Nov 27: Pleasant' }))
    const view = await screen.findByRole('article', { name: 'Journal for Fri, Nov 27' })
    fireEvent.click(await within(view).findByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit Fri, Nov 27' })).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Pleasant, 5 of 5' })).toHaveAttribute('aria-pressed', 'true'))
    expect(within(dialog).getByRole('button', { name: 'Happy' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ date: '2026-11-27', felt_rating: 5, factors: ['friends'], note: 'Climbing with friends.' })
    expect(posts[0].mood_tags).toEqual(['content', 'calm', 'grateful', 'energized', 'happy', 'relaxed', 'hopeful', 'proud'].filter((t) => ['happy', 'calm', 'grateful', 'proud'].includes(t)))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('Saved Fri, Nov 27 · Pleasant')).toBeInTheDocument()
  })

  it('"Log this day" opens a fresh check-in for the selected empty day', async () => {
    mockJournalApi({ entries })
    renderWithProviders(<Journal />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sat, Nov 28: not logged' }))
    const view = await screen.findByRole('article', { name: 'Journal for Sat, Nov 28' })
    fireEvent.click(within(view).getByRole('button', { name: 'Log this day' }))
    expect(await screen.findByRole('heading', { name: 'Log Sat, Nov 28' })).toBeInTheDocument()
  })

  it('tells the user when the backend is unreachable instead of showing a blank page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, json: () => Promise.resolve({}) })))
    renderWithProviders(<Journal />)
    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(/could not load/i)
  })
})
