import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CoachNote } from '../../lib/api'
import { renderWithProviders } from '../checkin/testUtils'
import { CoachNotesCard, parseNote } from './CoachNotesCard'

const note = (over: Partial<CoachNote> & { id: number }): CoachNote => ({
  created_at: '2026-12-06T08:00:00+00:00',
  note: `note ${over.id}`,
  source: 'desktop',
  for_date: '2026-12-06',
  kind: 'note',
  status: null,
  status_at: null,
  expired: false,
  ...over,
})

function mockNotes(notes: CoachNote[]) {
  let current = notes
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) })
    if (init?.method === 'PATCH') {
      const id = Number(url.split('/').pop())
      const status = JSON.parse(String(init.body)).status
      current = current.map((n) => (n.id === id ? { ...n, status } : n))
      return json(current.find((n) => n.id === id))
    }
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
  const digestText = 'You slept fine. Take a walk today.\n\n- Recovery: 72 (usual ~70)\n- Sleep: not synced yet\n- Flags: none'

  it('renders "- " lines as a real list under the recap paragraph', async () => {
    mockNotes([note({ id: 3, note: digestText, source: 'digest' })])
    renderWithProviders(<CoachNotesCard />)
    expect(await screen.findByText('You slept fine. Take a walk today.')).toBeInTheDocument()
    const items = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('Recovery: 72 (usual ~70)')
    expect(screen.getByText('Recovery:')).toHaveClass('font-semibold')
    expect(items[1]).toHaveTextContent('Sleep: not synced yet')
  })

  it('See all renders the list too', async () => {
    mockNotes([note({ id: 3, note: digestText, source: 'digest' }), note({ id: 1, for_date: '2026-12-04' })])
    renderWithProviders(<CoachNotesCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }))
    expect(screen.getByText('Flags:')).toHaveClass('font-semibold')
    expect(screen.getByText('Recovery:').closest('ul')?.querySelectorAll('li')).toHaveLength(3)
  })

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
    expect(screen.getByText('for Sun, Dec 6 · from Claude Desktop')).toBeInTheDocument()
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

  describe('things to try (R4-17)', () => {
    const tryNote = (over: Partial<CoachNote> & { id: number }) => note({ kind: 'try', status: 'open', ...over })

    it('shows open tries first with Done and Skip, then the latest observation', async () => {
      mockNotes([
        note({ id: 3, note: 'HRV is back in range.' }),
        tryNote({ id: 2, note: 'Lights out by 12:30.' }),
        note({ id: 1, note: 'Older observation' }),
      ])
      renderWithProviders(<CoachNotesCard />)
      const tries = await screen.findByRole('region', { name: 'Things to try' })
      expect(within(tries).getByText('Lights out by 12:30.')).toBeInTheDocument()
      expect(within(tries).getByRole('button', { name: /^Done/ })).toBeInTheDocument()
      expect(within(tries).getByRole('button', { name: /^Skip/ })).toBeInTheDocument()
      const obs = screen.getByRole('region', { name: 'Latest observation' })
      expect(obs).toHaveTextContent('HRV is back in range.')
      expect(obs).not.toHaveTextContent('Older observation')
      expect(tries.compareDocumentPosition(obs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('Done sends PATCH, refreshes the notes, and offers Undo', async () => {
      const fetchMock = mockNotes([tryNote({ id: 2, note: 'Lights out by 12:30.' })])
      renderWithProviders(<CoachNotesCard />)
      fireEvent.click(await screen.findByRole('button', { name: /^Done/ }))
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/coach/notes/2', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'done' }),
        }),
      )
      expect(await screen.findByText('Marked done.')).toBeInTheDocument()
      // the list was refetched after the PATCH
      await waitFor(() => expect(fetchMock.mock.calls.filter(([, i]) => !i).length).toBeGreaterThan(1))

      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/coach/notes/2', expect.objectContaining({ body: JSON.stringify({ status: 'open' }) })),
      )
      expect(await screen.findByRole('button', { name: /^Done/ })).toBeInTheDocument()
      expect(screen.queryByText('Marked done.')).not.toBeInTheDocument()
    })

    it('Skip sends PATCH skipped, and wording stays neutral', async () => {
      const fetchMock = mockNotes([tryNote({ id: 2 })])
      renderWithProviders(<CoachNotesCard />)
      fireEvent.click(await screen.findByRole('button', { name: /^Skip/ }))
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/coach/notes/2', expect.objectContaining({ body: JSON.stringify({ status: 'skipped' }) })),
      )
      expect(await screen.findByText('Marked skipped.')).toBeInTheDocument()
    })

    it('the undo window closes after a few seconds', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        mockNotes([tryNote({ id: 2 })])
        renderWithProviders(<CoachNotesCard />)
        fireEvent.click(await screen.findByRole('button', { name: /^Done/ }))
        expect(await screen.findByText('Marked done.')).toBeInTheDocument()
        await act(async () => {
          await vi.advanceTimersByTimeAsync(9000)
        })
        expect(screen.queryByText('Marked done.')).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('expired tries are not open: no buttons, and See all says No answer', async () => {
      mockNotes([
        note({ id: 3, note: 'Latest observation' }),
        tryNote({ id: 2, note: 'Old try', expired: true, for_date: '2026-11-20' }),
        tryNote({ id: 1, note: 'Skipped try', status: 'skipped', for_date: '2026-11-25' }),
      ])
      renderWithProviders(<CoachNotesCard />)
      expect(await screen.findByText('Latest observation')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Things to try' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'See all' }))
      expect(screen.getByRole('region', { name: 'Wed, Nov 25' })).toHaveTextContent('Try · Skipped')
      expect(screen.getByRole('region', { name: 'Fri, Nov 20' })).toHaveTextContent('Try · No answer')
      expect(screen.getByRole('region', { name: 'Sun, Dec 6' })).toHaveTextContent('Observation')
    })

    it('See all shows each kind and outcome', async () => {
      mockNotes([
        tryNote({ id: 3, note: 'Open try' }),
        tryNote({ id: 2, note: 'Done try', status: 'done', for_date: '2026-12-05' }),
        note({ id: 1, note: 'Plain observation', for_date: '2026-12-04' }),
      ])
      renderWithProviders(<CoachNotesCard />)
      fireEvent.click(await screen.findByRole('button', { name: 'See all' }))
      expect(screen.getByRole('region', { name: 'Sun, Dec 6' })).toHaveTextContent('Try · Open')
      expect(screen.getByRole('region', { name: 'Sat, Dec 5' })).toHaveTextContent('Try · Done')
      expect(screen.getByRole('region', { name: 'Fri, Dec 4' })).toHaveTextContent('Observation')
    })
  })
})


describe('parseNote: light markdown from the model', () => {
  it('drops **bold** and headings, and treats "* " as a bullet', () => {
    expect(parseNote('# Title\nIt is **mostly** sleep.\n\n* **Sleep:** 5h 48m')).toEqual([
      { type: 'p', text: 'Title It is mostly sleep.' },
      { type: 'ul', items: ['Sleep: 5h 48m'] },
    ])
  })
})
