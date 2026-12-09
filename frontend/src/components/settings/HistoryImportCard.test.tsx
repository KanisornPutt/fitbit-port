import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HistoryImportCard, type HistoryImportProgress } from './HistoryImportCard'

const type = (data_type: string, status: string, extra = {}) => ({
  data_type, status, oldest_fetched: null, earliest_available: '2026-07-30', updated_at: null, error: null, ...extra,
})
const idle: HistoryImportProgress = {
  running: false,
  status: 'idle',
  types: [type('workouts', 'pending'), type('total-calories', 'pending'), { ...type('steps', 'done'), earliest_available: null }] as HistoryImportProgress['types'],
}

function setup(get: HistoryImportProgress, post: { ok: boolean; status?: number; body?: unknown } = { ok: true }) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
    if (url === '/sync/history-import' && init?.method === 'POST')
      return { ok: post.ok, status: post.status ?? 202, json: async () => post.body ?? { status: 'started' } }
    if (url === '/sync/history-import') return { ok: true, json: async () => get }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <HistoryImportCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('HistoryImportCard', () => {
  it('explains the import and offers the button', async () => {
    setup(idle)
    expect(await screen.findByText(/one-time import/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import full history' })).toBeEnabled()
  })

  it('starts the import with a POST', async () => {
    const fetchMock = setup(idle)
    fireEvent.click(await screen.findByRole('button', { name: 'Import full history' }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/sync/history-import', { method: 'POST' }),
    )
  })

  it('shows per-type progress while running', async () => {
    setup({
      running: true,
      status: 'running',
      types: [type('workouts', 'running', { oldest_fetched: '2026-08-19' }), type('total-calories', 'pending')] as HistoryImportProgress['types'],
    })
    expect(await screen.findByText('Importing…', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText(/In progress · back to/)).toBeInTheDocument()
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Importing…' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).toHaveAccessibleDescription('An import is already running.')
  })

  it('shows the done state without the button', async () => {
    setup({ running: false, status: 'done', types: [type('workouts', 'done')] as HistoryImportProgress['types'] })
    expect(await screen.findByText('Import done')).toBeInTheDocument()
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Import full history|Resume import/ })).toBeNull()
  })

  it('shows failures and offers to resume', async () => {
    setup({
      running: false,
      status: 'failed',
      types: [type('workouts', 'failed', { error: 'GET x -> 500: boom' }), type('total-calories', 'done')] as HistoryImportProgress['types'],
    })
    expect(await screen.findByText('Import incomplete')).toBeInTheDocument()
    expect(screen.getByText(/GET x -> 500: boom/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume import' })).toBeEnabled()
  })

  it('reports a refused start', async () => {
    setup(idle, { ok: false, status: 409, body: { detail: 'A history import is already running.' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Import full history' }))
    expect(await screen.findByText('A history import is already running.')).toBeInTheDocument()
  })
})
