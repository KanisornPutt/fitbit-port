import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type TakeoutProgress, TakeoutImportSection } from './TakeoutImportSection'

const t = (type: string, label: string, status: string, extra = {}) => ({
  type, label, status, rows_imported: 0, skipped_existing: 0, first_date: null, last_date: null,
  files_total: 1, files_done: 0, errors: [], ...extra,
})
const idle: TakeoutProgress = {
  running: false, status: 'idle', path: null, unknown_count: 0, unknown_files: [], error: null,
  types: [t('sleep', 'Sleep', 'pending')] as TakeoutProgress['types'],
}

function setup(get: TakeoutProgress, post: { ok: boolean; status?: number; body?: unknown } = { ok: true }) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
    if (url === '/api/takeout/import' && init?.method === 'POST')
      return { ok: post.ok, status: post.status ?? 202, json: async () => post.body ?? { status: 'started' } }
    if (url === '/api/takeout/import') return { ok: true, json: async () => get }
    if (url === '/api/takeout/pick/zip') return { ok: true, status: 200, json: async () => ({ path: '/home/me/takeout.zip' }) }
    if (url === '/api/takeout/pick/folder')
      return { ok: false, status: 501, json: async () => ({ detail: 'No file picker is available here. Type the path instead.' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TakeoutImportSection />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('TakeoutImportSection', () => {
  it('needs a path before the button works', async () => {
    setup(idle)
    expect(await screen.findByText('Import a Fitbit export (Google Takeout)')).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Import' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).toHaveAccessibleDescription('Choose the export or type its path first.')
    fireEvent.change(screen.getByLabelText('Path to the export'), { target: { value: '/tmp/export.zip' } })
    expect(screen.getByRole('button', { name: 'Import' })).not.toHaveAttribute('aria-disabled')
  })

  it('fills the path from the file picker, and explains when there is none', async () => {
    setup(idle)
    fireEvent.click(await screen.findByRole('button', { name: 'Choose .zip…' }))
    await waitFor(() => expect(screen.getByLabelText('Path to the export')).toHaveValue('/home/me/takeout.zip'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    expect(await screen.findByText(/Type the path instead/)).toBeInTheDocument()
  })

  it('posts the trimmed path', async () => {
    const fetchMock = setup(idle)
    fireEvent.change(await screen.findByLabelText('Path to the export'), { target: { value: '  /tmp/export.zip ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/takeout/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '/tmp/export.zip' }),
      }),
    )
  })

  it('shows the refusal in plain words', async () => {
    setup(idle, { ok: false, status: 400, body: { detail: 'Nothing was found at that path. Check it and try again.' } })
    fireEvent.change(await screen.findByLabelText('Path to the export'), { target: { value: '/nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    expect(await screen.findByText(/Nothing was found at that path/)).toBeInTheDocument()
  })

  it('shows running progress and disables the button', async () => {
    setup({ ...idle, running: true, status: 'running', types: [t('sleep', 'Sleep', 'running')] as TakeoutProgress['types'] })
    expect(await screen.findByText('In progress')).toBeInTheDocument()
    expect(screen.getByText('Importing…', { selector: 'span' })).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Importing…' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).toHaveAccessibleDescription('An import is already running.')
  })

  it('shows done rows with date range, skipped days, and unknown files', async () => {
    setup({
      ...idle, status: 'done', unknown_count: 2, unknown_files: ['a/profile.json', 'b/x.json'],
      types: [
        t('sleep', 'Sleep', 'done', { rows_imported: 12, skipped_existing: 3, first_date: '2024-03-02', last_date: '2024-03-30' }),
        t('steps', 'Steps', 'absent'),
      ] as TakeoutProgress['types'],
    })
    expect(await screen.findByText('Import done')).toBeInTheDocument()
    expect(screen.getByText(/12 rows added/)).toBeInTheDocument()
    expect(screen.getByText(/3 rows left as is/)).toBeInTheDocument()
    expect(screen.queryByText('Steps')).toBeNull()
    expect(screen.getByText(/2 files in the export were not recognised/)).toBeInTheDocument()
  })

  it('lists unreadable files and offers to resume', async () => {
    setup({
      ...idle, status: 'failed',
      types: [t('sleep', 'Sleep', 'failed', { errors: ['sleep-2024-04-01.json: could not be read (not valid JSON)'] })] as TakeoutProgress['types'],
    })
    expect(await screen.findByText('Import incomplete')).toBeInTheDocument()
    expect(screen.getByText(/could not be read \(not valid JSON\)/)).toBeInTheDocument()
    expect(screen.getByText('Did not finish')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Path to the export'), { target: { value: '/x.zip' } })
    expect(screen.getByRole('button', { name: 'Resume import' })).toBeEnabled()
  })
})
