import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PageCoachNote, nodeText } from './PageCoachNote'
import { jsonResponse, makeClient, mockFetch } from './testUtils'

const ok = (text = 'You slept less than usual. Go easy today.', forces_left = 5) => ({
  status: 'ok', page: 'sleep', coach_day: '2026-12-07', text, created_at: '2026-12-07T01:00:00Z', model: 'sonnet', forces_left,
})

function setup(routes: Parameters<typeof mockFetch>[0]) {
  const fetchMock = mockFetch(routes)
  render(
    <QueryClientProvider client={makeClient()}>
      <PageCoachNote
        page="sleep"
        headline={
          <>
            You slept <em>6h 10m</em>
          </>
        }
        lede={<b>Less than usual.</b>}
        numbers={{ asleep: '6h 10m' }}
      />
    </QueryClientProvider>,
  )
  return fetchMock
}
const posts = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.filter(([, i]) => i?.method === 'POST')

afterEach(() => vi.unstubAllGlobals())

describe('nodeText', () => {
  it('flattens elements, arrays and numbers', () => {
    expect(nodeText(<>a <em>b</em>{[1, null, false, 'c']}</>)).toBe('a b1c')
  })
})

describe('PageCoachNote', () => {
  it('shows today\'s note without calling the model again', async () => {
    const fetchMock = setup({ 'GET /api/page-notes/sleep': () => jsonResponse(ok()) })
    expect(await screen.findByText('You slept less than usual. Go easy today.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write a new note' })).toBeEnabled()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('asks once with the page text when there is no note, with a loading line meanwhile', async () => {
    let release!: (v: unknown) => void
    const fetchMock = setup({
      'GET /api/page-notes/sleep': () => jsonResponse({ status: 'none' }),
      'POST /api/page-notes/sleep': () => new Promise((r) => (release = r)),
    })
    expect(await screen.findByText('The coach is writing a note…')).toBeInTheDocument()
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(JSON.parse(posts(fetchMock)[0][1].body)).toEqual({
      headline: 'You slept 6h 10m', lede: 'Less than usual.', numbers: { asleep: '6h 10m' }, force: false,
    })
    release(jsonResponse(ok('Fresh note.')))
    expect(await screen.findByText('Fresh note.')).toBeInTheDocument()
    expect(posts(fetchMock)).toHaveLength(1)
  })

  it('shows nothing when page notes are off or the read fails', async () => {
    setup({ 'GET /api/page-notes/sleep': () => jsonResponse({ status: 'off' }) })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Coach note' })).not.toBeInTheDocument()
    expect(screen.queryByText('Coach')).not.toBeInTheDocument()
  })

  it('shows a small retry link on failure, not an error page', async () => {
    let n = 0
    const fetchMock = setup({
      'GET /api/page-notes/sleep': () => jsonResponse({ status: 'none' }),
      'POST /api/page-notes/sleep': () => (n++ === 0 ? jsonResponse({ detail: 'x' }, 503) : jsonResponse(ok('Second try worked.'))),
    })
    expect(await screen.findByText(/Couldn't write a note/)).toBeInTheDocument()
    expect(posts(fetchMock)).toHaveLength(1) // no automatic retry loop
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Second try worked.')).toBeInTheDocument()
  })

  it('Write a new note forces a fresh one, disabled while it works', async () => {
    let release!: (v: unknown) => void
    const fetchMock = setup({
      'GET /api/page-notes/sleep': () => jsonResponse(ok('Old note.')),
      'POST /api/page-notes/sleep': () => new Promise((r) => (release = r)),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Write a new note' }))
    expect(await screen.findByText('Writing a new note…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write a new note' })).toBeDisabled()
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(JSON.parse(posts(fetchMock)[0][1].body).force).toBe(true)
    release(jsonResponse(ok('Newer note.', 4)))
    expect(await screen.findByText('Newer note.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Write a new note' })).toBeEnabled()
  })

  it('shows the friendly cap message on 429 and keeps the note', async () => {
    setup({
      'GET /api/page-notes/sleep': () => jsonResponse(ok('Old note.', 0)),
      'POST /api/page-notes/sleep': () => jsonResponse({ detail: "That's enough new notes for this page today." }, 429),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Write a new note' }))
    expect(await screen.findByText("That's enough new notes for this page today.")).toBeInTheDocument()
    expect(screen.getByText('Old note.')).toBeInTheDocument()
  })
})

describe('PageCoachNote writing state (backlog 25)', () => {
  it('first note: dots, skeleton and one status line', async () => {
    setup({
      'GET /api/page-notes/sleep': () => jsonResponse({ status: 'none' }),
      'POST /api/page-notes/sleep': () => new Promise(() => {}),
    })
    expect(await screen.findByRole('status')).toHaveTextContent('The coach is writing a note…')
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByTestId('writing-skeleton')).toHaveAttribute('aria-hidden', 'true')
    expect(document.querySelector('.fp-dots')).toHaveAttribute('aria-hidden', 'true')
  })

  it('re-write keeps the old note dimmed, with no skeleton, and the new note fades in', async () => {
    let release!: (v: unknown) => void
    setup({
      'GET /api/page-notes/sleep': () => jsonResponse(ok('Old note.')),
      'POST /api/page-notes/sleep': () => new Promise((r) => (release = r)),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Write a new note' }))
    expect(await screen.findByText('Writing a new note…')).toBeInTheDocument()
    expect(screen.getByText('Old note.')).toHaveClass('fp-breathe-old')
    expect(screen.queryByTestId('writing-skeleton')).toBeNull()
    expect(document.querySelector('.fp-dots')).not.toBeNull()
    release(jsonResponse({ ...ok('Newer note.'), created_at: '2026-12-07T02:00:00Z' }))
    const fresh = await screen.findByText('Newer note.')
    expect(fresh).toHaveClass('fp-fade-note')
    expect(fresh).not.toHaveClass('fp-breathe-old')
    expect(document.querySelector('.fp-dots')).toBeNull()
  })

  it('shows the writing state after coming back, and re-reads every 3 s until the note lands', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let n = 0
      const fetchMock = setup({
        'GET /api/page-notes/sleep': () => (n++ === 0 ? jsonResponse({ ...ok('Old note.'), writing: true }) : jsonResponse(ok('Landed note.'))),
      })
      expect(await screen.findByText('Writing a new note…')).toBeInTheDocument()
      expect(posts(fetchMock)).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(3100)
      expect(await screen.findByText('Landed note.')).toBeInTheDocument()
      expect(screen.queryByText('Writing a new note…')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('writtenLabel', () => {
  it('shows the time for a note written today, and the date too for an earlier one', async () => {
    const { writtenLabel } = await import('./PageCoachNote')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 7, 18, 40))
    expect(writtenLabel(new Date(2026, 11, 7, 18, 31).toISOString())).toBe('Written 6:31 PM')
    expect(writtenLabel(new Date(2026, 11, 6, 23, 40).toISOString())).toBe('Written Sun, Dec 6 · 11:40 PM')
    vi.useRealTimers()
  })
})
