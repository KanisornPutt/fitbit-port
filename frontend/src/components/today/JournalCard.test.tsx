import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { entry, mockJournalApi, renderWithProviders } from '../checkin/testUtils'
import { JournalCard } from './JournalCard'

const TODAY = '2026-11-30'

beforeEach(() => {
  // Pin "now" to TODAY (fake only Date, so query timers and promises run normally).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 30, 10, 0))
  HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
})

describe("Today's journal card (R2-08)", () => {
  it('not logged: the five labelled faces, each one tap from the check-in', async () => {
    mockJournalApi()
    renderWithProviders(<JournalCard today={TODAY} />)
    expect(screen.getByRole('heading', { name: 'How did today feel?' })).toBeInTheDocument()
    const faces = await screen.findByRole('group', { name: 'How did today feel?' })
    expect(within(faces).getAllByRole('button')).toHaveLength(5)
    for (const name of ['Unpleasant, 1 of 5', 'Mildly unpleasant, 2 of 5', 'Neutral, 3 of 5', 'Mildly pleasant, 4 of 5', 'Pleasant, 5 of 5']) {
      expect(within(faces).getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByText('Logged today')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the last 7 days as a mood strip, with unlogged days marked', async () => {
    mockJournalApi({
      entries: [
        entry({ date: '2026-11-24', felt_rating: 2 }), // Tue, first day of the strip
        entry({ date: '2026-11-28', felt_rating: 4 }),
        entry({ date: '2026-11-20', felt_rating: 5 }), // before the strip: not counted
      ],
    })
    renderWithProviders(<JournalCard today={TODAY} />)
    expect(await screen.findByText('2 of 7 days logged')).toBeInTheDocument()
    const strip = screen.getByRole('list', { name: 'Moods logged over the last 7 days' })
    const days = within(strip).getAllByRole('button')
    expect(days).toHaveLength(7)
    expect(days[6]).toHaveAttribute('aria-pressed', 'true') // today is shown when the page opens
    expect(days[0]).toHaveAccessibleName('Tue, Nov 24: Mildly unpleasant')
    expect(days[6]).toHaveAccessibleName('Mon, Nov 30: not logged')
    expect(within(days[6]).getByText('Today')).toBeInTheDocument()
  })

  it('has no old form: no checkboxes, no date field, no "Daily journal"', async () => {
    mockJournalApi()
    const { container } = renderWithProviders(<JournalCard today={TODAY} />)
    await screen.findByRole('group', { name: 'How did today feel?' })
    expect(container.querySelector('input')).toBeNull()
    expect(screen.queryByText('Daily journal')).not.toBeInTheDocument()
  })

  it('tapping a face opens the shared check-in with that mood picked, on today', async () => {
    mockJournalApi()
    renderWithProviders(<JournalCard today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Mildly pleasant, 4 of 5' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Log today' })).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Mildly pleasant, 4 of 5' })).toHaveAttribute('aria-pressed', 'true'))
    expect(within(dialog).getByRole('button', { name: 'Calm' })).toBeInTheDocument()
  })

  it('saving from the card posts today and shows the logged summary', async () => {
    const day = entry({ date: TODAY, felt_rating: 5, mood_tags: ['happy'] })
    const { posts } = mockJournalApi()
    renderWithProviders(<JournalCard today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Pleasant, 5 of 5' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('button', { name: 'Happy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ date: day.date, felt_rating: 5, mood_tags: [], factors: [] })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('logged: a read summary with a pill, up to three feelings, factors, the note and Edit', async () => {
    mockJournalApi({
      entries: [
        entry({ date: TODAY, felt_rating: 4, mood_tags: ['calm', 'content', 'happy', 'tired'], factors: ['work', 'fitness'], note: 'Productive morning.' }),
      ],
    })
    renderWithProviders(<JournalCard today={TODAY} />)
    expect(await screen.findByText('Logged today')).toBeInTheDocument()
    expect(screen.getByText('Mildly pleasant')).toBeInTheDocument()
    expect(screen.getByText('4 of 5 overall')).toBeInTheDocument()
    expect(screen.getByText('Calm')).toBeInTheDocument()
    expect(screen.getByText('Content')).toBeInTheDocument()
    expect(screen.getByText('Happy')).toBeInTheDocument()
    expect(screen.queryByText('Tired')).not.toBeInTheDocument()
    expect(screen.getByText('+1 more')).toBeInTheDocument()
    expect(screen.getByText('Work')).toBeInTheDocument()
    expect(screen.getByText('Fitness')).toBeInTheDocument()
    expect(screen.getByText('Productive morning.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'How did today feel?' })).not.toBeInTheDocument()
  })

  it('Edit opens the check-in filled in', async () => {
    mockJournalApi({ entries: [entry({ date: TODAY, felt_rating: 4, mood_tags: ['calm'], factors: ['work'] })] })
    renderWithProviders(<JournalCard today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit today' })).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Calm' })).toHaveAttribute('aria-pressed', 'true'))
  })

  it('tapping a logged past day shows its entry, with Edit for that day and Back to today', async () => {
    mockJournalApi({ entries: [entry({ date: '2026-11-28', felt_rating: 4, note: 'Long walk.' })] })
    renderWithProviders(<JournalCard today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sat, Nov 28: Mildly pleasant' }))
    expect(screen.getByRole('button', { name: 'Sat, Nov 28: Mildly pleasant' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: 'How did Saturday feel?' })).toBeInTheDocument()
    expect(screen.getByText('Long walk.')).toBeInTheDocument()
    expect(screen.getByText('Logged')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit Sat, Nov 28' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getAllByRole('button', { name: /close|cancel/i })[0])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Back to today' }))
    expect(screen.getByRole('heading', { name: 'How did today feel?' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back to today' })).not.toBeInTheDocument()
  })

  it('an unlogged past day offers the faces and saves to that date', async () => {
    const { posts } = mockJournalApi()
    renderWithProviders(<JournalCard today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sun, Nov 29: not logged' }))
    expect(screen.getByRole('heading', { name: 'How did yesterday feel?' })).toBeInTheDocument()
    expect(screen.getByText('Not logged yet. Pick the closest one to log this day.')).toBeInTheDocument()
    const faces = screen.getByRole('group', { name: 'How did yesterday feel?' })
    fireEvent.click(within(faces).getByRole('button', { name: 'Neutral, 3 of 5' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Log Sun, Nov 29' })).toBeInTheDocument()
    await within(dialog).findByRole('button', { name: 'Calm' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ date: '2026-11-29', felt_rating: 3 })
  })

  it('says so when the journal cannot be loaded', async () => {
    mockJournalApi({ options: null })
    renderWithProviders(<JournalCard today={TODAY} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load the journal/i)
  })

  describe('when it was logged (Asia/Bangkok)', () => {
    // 13:45 UTC = 8:45 PM in Bangkok (UTC+7).
    const logged = '2026-11-30T13:45:00Z'

    async function shows(e: Parameters<typeof entry>[0], text: string | null) {
      mockJournalApi({ entries: [entry(e)] })
      renderWithProviders(<JournalCard today={TODAY} />)
      await screen.findByText('Logged today')
      if (text) expect(screen.getByText(text)).toBeInTheDocument()
      else expect(screen.queryByText(/^Logged (?!today)/)).not.toBeInTheDocument()
    }

    it('logged only', () => shows({ date: TODAY, logged_at: logged, updated_at: logged }, 'Logged 8:45 PM'))
    it('edited more than a minute later', () =>
      shows({ date: TODAY, logged_at: logged, updated_at: '2026-11-30T14:10:00Z' }, 'Logged 8:45 PM · edited 9:10 PM'))
    it('an edit within a minute is not shown', () =>
      shows({ date: TODAY, logged_at: logged, updated_at: '2026-11-30T13:45:50Z' }, 'Logged 8:45 PM'))
    it('backfilled on a different day includes the day', () =>
      shows({ date: TODAY, logged_at: '2026-12-06T13:45:00Z', updated_at: '2026-12-06T13:45:00Z' }, 'Logged Sun, Dec 6 · 8:45 PM'))
    it('no line for old entries', () => shows({ date: TODAY, logged_at: null, updated_at: null }, null))
  })
})
