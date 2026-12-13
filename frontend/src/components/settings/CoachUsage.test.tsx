import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, makeClient, mockFetch } from '../coach/testUtils'
import { CoachCard } from './CoachCard'
import { usageTotals } from './CoachUsage'

const SETTINGS = { digest_enabled: true, coach_enabled: true, digest: { last_run_at: null, last_status: null, today_note_id: null } }
const DAILY = [
  { date: '2026-12-05', chats: 1, digests: 1, turns: 7, tool_calls: 5 },
  { date: '2026-12-06', chats: 0, digests: 0, turns: 0, tool_calls: 0 },
  { date: '2026-12-07', chats: 2, digests: 1, page_notes: 3, turns: 9, tool_calls: 8 },
]

function setup(extra: Record<string, () => unknown> = {}) {
  const fetchMock = mockFetch({
    'GET /api/coach/settings': () => jsonResponse(SETTINGS),
    'GET /api/chat/usage': () => jsonResponse({ days: 14, entries: [], daily: DAILY }),
    ...extra,
  })
  render(
    <QueryClientProvider client={makeClient()}>
      <CoachCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('usage meter', () => {
  it('shows chats, digests and model turns per day in plain words, newest first', async () => {
    const fetchMock = setup()
    const table = await screen.findByRole('table', { name: /Chats, digests, page notes and model turns per day/ })
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/usage?days=14')
    expect(screen.getByText(/3 chats, 2 digests, 3 page notes and 16 model turns/)).toBeInTheDocument()
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('Mon, Dec 7')
    expect(rows[0]).toHaveTextContent('2')
    expect(rows[1]).toHaveTextContent('Sun, Dec 6')
    expect(rows[1]).toHaveTextContent('–')
  })

  it('says nothing used yet for an empty log, and copes with an error', async () => {
    setup({ 'GET /api/chat/usage': () => jsonResponse({ days: 14, entries: [], daily: [] }) })
    expect(await screen.findByText('Nothing used yet.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('totals', () => {
    expect(usageTotals(DAILY)).toEqual({ chats: 3, digests: 2, notes: 3, weekly: 0, turns: 16 })
  })

  it('does not break the card when the usage call fails', async () => {
    setup({ 'GET /api/chat/usage': () => jsonResponse({}, 500) })
    expect(await screen.findByText("Usage isn't available right now.")).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Morning digest' })).toBeInTheDocument()
  })
})

describe('Delete all chats', () => {
  it('asks first; keeping them calls nothing', async () => {
    const fetchMock = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all chats' }))
    expect(screen.getByRole('group', { name: 'Confirm deleting all chats' })).toHaveTextContent("This can't be undone")
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(screen.getByRole('button', { name: 'Delete all chats' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'DELETE')).toBe(false)
  })

  it('deletes after the confirmation', async () => {
    const fetchMock = setup({ 'DELETE /api/chat/conversations': () => ({ ok: true, status: 204, json: async () => ({}) }) })
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all chats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete all' }))
    expect(await screen.findByText('All chats deleted.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/conversations', { method: 'DELETE' })
  })

  it('reports a failure', async () => {
    setup({ 'DELETE /api/chat/conversations': () => jsonResponse({}, 500) })
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all chats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete all' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Couldn't delete the chats/))
  })
})
