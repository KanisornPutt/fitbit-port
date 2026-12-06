import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CoachNote } from '../../lib/api'
import { renderWithProviders } from '../checkin/testUtils'
import { CoachNotesCard } from './CoachNotesCard'

const note = (over: Partial<CoachNote> & { id: number }): CoachNote => ({
  created_at: '2026-12-06T08:00:00+00:00',
  note: `note ${over.id}`,
  source: 'desktop',
  for_date: '2026-12-06',
  ...over,
})

function mockNotes(notes: CoachNote[]) {
  let current = notes
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) })
    if (init?.method === 'DELETE') {
      const id = Number(url.split('/').pop())
      current = current.filter((n) => n.id !== id)
      return json({})
    }
    return json({ notes: current })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('Coach notes card (R4-08)', () => {
  it('empty: tells the user how to get a note', async () => {
    mockNotes([])
    renderWithProviders(<CoachNotesCard />)
    expect(await screen.findByText('No coach notes yet.')).toBeInTheDocument()
    expect(screen.getByText('Ask Claude to save one after a check-in.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'See all' })).not.toBeInTheDocument()
  })

  it('shows the latest note with its day and source, and only that note', async () => {
    mockNotes([note({ id: 2, note: 'Keep the evening walk.' }), note({ id: 1, note: 'Older note', for_date: '2026-12-04', source: 'digest' })])
    renderWithProviders(<CoachNotesCard />)
    expect(await screen.findByText('Keep the evening walk.')).toBeInTheDocument()
    expect(screen.getByText('Sun, Dec 6').parentElement).toHaveTextContent('for Sun, Dec 6 · from Claude Desktop')
    expect(screen.queryByText('Older note')).not.toBeInTheDocument()
  })

  it('See all lists every note under its day, and Show less collapses it', async () => {
    mockNotes([note({ id: 2 }), note({ id: 1, note: 'Older note', for_date: '2026-12-04', source: 'digest' })])
    renderWithProviders(<CoachNotesCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }))
    expect(screen.getByText('Older note')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Fri, Dec 4' })).toHaveTextContent('from the morning digest')
    expect(screen.getByRole('region', { name: 'Sun, Dec 6' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByText('Older note')).not.toBeInTheDocument()
  })

  it('delete asks first, and only DELETEs on confirm', async () => {
    const fetchMock = mockNotes([note({ id: 2 }), note({ id: 1, note: 'Older note', for_date: '2026-12-04' })])
    renderWithProviders(<CoachNotesCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete note for Fri, Dec 4' }))
    expect(fetchMock).not.toHaveBeenCalledWith('/api/coach/notes/1', expect.objectContaining({ method: 'DELETE' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete note' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/coach/notes/1', { method: 'DELETE' }))
    await waitFor(() => expect(screen.queryByText('Older note')).not.toBeInTheDocument())
  })

  it('keeping a note sends no DELETE', async () => {
    const fetchMock = mockNotes([note({ id: 2 }), note({ id: 1, note: 'Older note' })])
    renderWithProviders(<CoachNotesCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete note for/ })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method: 'DELETE' }))
  })
})
