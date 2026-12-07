import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { vi } from 'vitest'
import type { CoachNote } from '../../lib/api'
import { localDateKey } from '../../lib/dates'
import * as chat from '../coach/ChatProvider'
import { jsonResponse, makeClient, mockFetch } from '../coach/testUtils'
import { CoachInsightCard, summarizeTries } from './CoachInsightCard'

const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return localDateKey(d)
}
const note = (over: Partial<CoachNote>): CoachNote => ({
  id: 1, created_at: '2026-12-01T00:00:00Z', note: 'x', source: 'chat', for_date: daysAgo(1), kind: 'note',
  status: null, status_at: null, expired: false, ...over,
})

function setup(notes: CoachNote[], prefill = vi.fn()) {
  mockFetch({ 'GET /api/coach/notes': () => jsonResponse({ notes }) })
  vi.spyOn(chat, 'useChat').mockReturnValue({ prefill } as unknown as ReturnType<typeof chat.useChat>)
  render(
    <QueryClientProvider client={makeClient()}>
      <CoachInsightCard />
    </QueryClientProvider>,
  )
  return prefill
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('summarizeTries', () => {
  it('counts done, skipped and no-answer tries from the last 30 days only', () => {
    const s = summarizeTries([
      note({ id: 1, kind: 'try', status: 'done' }),
      note({ id: 2, kind: 'try', status: 'done', for_date: daysAgo(29) }),
      note({ id: 3, kind: 'try', status: 'skipped' }),
      note({ id: 4, kind: 'try', status: 'open', expired: true, for_date: daysAgo(12) }),
      note({ id: 5, kind: 'try', status: 'open' }), // still open: not counted
      note({ id: 6, kind: 'try', status: 'done', for_date: daysAgo(45) }), // too old
      note({ id: 7, kind: 'note' }),
    ])
    expect(s).toEqual({ done: 2, skipped: 1, noAnswer: 1 })
  })
})

describe('CoachInsightCard', () => {
  it('shows the latest insight with date and source, and the 30-day tries summary', async () => {
    setup([
      note({ id: 3, kind: 'insight', note: 'Your HRV runs higher in weeks with 3+ workouts.', for_date: '2026-12-06', source: 'chat' }),
      note({ id: 2, kind: 'insight', note: 'Older pattern.', for_date: '2026-11-20' }),
      note({ id: 4, kind: 'try', status: 'done' }),
      note({ id: 5, kind: 'try', status: 'skipped' }),
    ])
    expect(await screen.findByText('Your HRV runs higher in weeks with 3+ workouts.')).toBeInTheDocument()
    expect(screen.queryByText('Older pattern.')).not.toBeInTheDocument()
    expect(screen.getByText(/from the dashboard chat/)).toBeInTheDocument()
    expect(screen.getByText('1 done · 1 skipped · 0 no answer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask the coach' })).not.toBeInTheDocument()
  })

  it('empty state points to the weekly review and prefills the chat without sending', async () => {
    const fetchMock = mockFetch({ 'GET /api/coach/notes': () => jsonResponse({ notes: [] }) })
    const prefill = vi.fn()
    vi.spyOn(chat, 'useChat').mockReturnValue({ prefill } as unknown as ReturnType<typeof chat.useChat>)
    render(
      <QueryClientProvider client={makeClient()}>
        <CoachInsightCard />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Run a weekly review with the coach to get your first insight.')).toBeInTheDocument()
    expect(screen.getByText(/No tries in the last 30 days yet/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ask the coach' }))
    expect(prefill).toHaveBeenCalledWith('Do my weekly review')
    expect(fetchMock.mock.calls.every(([, i]) => (i?.method ?? 'GET') === 'GET')).toBe(true) // nothing sent
  })

  it('says so when the notes cannot be loaded', async () => {
    mockFetch({ 'GET /api/coach/notes': () => jsonResponse({}, 500) })
    vi.spyOn(chat, 'useChat').mockReturnValue({ prefill: vi.fn() } as unknown as ReturnType<typeof chat.useChat>)
    render(
      <QueryClientProvider client={makeClient()}>
        <CoachInsightCard />
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load/)
  })
})
