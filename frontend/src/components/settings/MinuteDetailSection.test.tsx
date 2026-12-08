import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinuteDetailSection } from './MinuteDetailSection'

const detail = {
  keep_years: 0,
  cutoff_applied: null,
  db_bytes: 30 * 1024 * 1024,
  approximate: true,
  choices: [1, 2, 3, 4, 5].map((y) => ({ years: y, cutoff: `${2026 - y}-12-01`, rows: 1000 * (6 - y), approx_bytes_freed: (6 - y) * 2 * 1024 * 1024 })),
}

function setup(putOk = true) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/backup/minute-detail' && init?.method === 'PUT')
      return putOk
        ? { ok: true, json: async () => ({ keep_years: 1, cutoff: '2025-12-01', removed: {}, backup: 'b.db.gz', bytes_before: 31457280, bytes_after: 20971520 }) }
        : { ok: false, status: 500, json: async () => ({ detail: 'shrinking cancelled, nothing was removed: disk full' }) }
    if (url === '/api/backup/minute-detail') return { ok: true, json: async () => detail }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MinuteDetailSection />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('MinuteDetailSection', () => {
  it('defaults to keep everything and shows size and per-choice savings', async () => {
    setup()
    const select = (await screen.findByRole('combobox')) as HTMLSelectElement
    expect(select.value).toBe('0')
    expect(screen.getByText(/30\.0 MB now/)).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(6)
    expect(screen.getByRole('option', { name: /Last 1 year — frees about 10\.0 MB/ })).toBeInTheDocument()
  })

  it('asks for confirmation before shrinking, then saves', async () => {
    const fetchMock = setup()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '1' } })
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent("can't be undone, except by restoring a backup")
    expect(dialog).toHaveTextContent('A backup is made first')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Back up and remove' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('30.0 MB to 20.0 MB'))
    expect(fetchMock).toHaveBeenCalledWith('/api/backup/minute-detail', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ keep_years: 1 }) }))
  })

  it('cancel leaves the setting untouched', async () => {
    const fetchMock = setup()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '3' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('shows the server error when the backup fails', async () => {
    setup(false)
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '2' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Back up and remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was removed')
  })
})
