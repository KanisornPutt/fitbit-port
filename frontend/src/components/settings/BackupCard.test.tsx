import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupCard, formatBytes } from './BackupCard'

const base = { dir: '/home/u/.local/share/fitbit-port/backups', count: 3, last_backup_at: '2026-12-05T03:00:00+07:00', last_size_bytes: 2_621_440 }

function setup(responses: { status: unknown; now?: unknown; nowOk?: boolean }) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
    if (url === '/api/backup/status') return { ok: true, json: async () => responses.status }
    if (url === '/api/backup/now' && init?.method === 'POST')
      return { ok: responses.nowOk !== false, status: 500, json: async () => responses.now }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <BackupCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('BackupCard', () => {
  it('shows size, count and folder', async () => {
    setup({ status: base })
    expect(await screen.findByText(/2\.5 MB compressed/)).toBeInTheDocument()
    expect(screen.getByText(/3 backups kept/)).toBeInTheDocument()
    expect(screen.getByText(base.dir)).toBeInTheDocument()
  })

  it('shows an empty state', async () => {
    setup({ status: { ...base, count: 0, last_backup_at: null, last_size_bytes: null } })
    expect(await screen.findByText('No backup yet.')).toBeInTheDocument()
    expect(screen.getByText('No backups yet')).toBeInTheDocument()
  })

  it('backs up now and shows done', async () => {
    const fetchMock = setup({ status: { ...base, count: 0, last_backup_at: null, last_size_bytes: null }, now: base })
    fireEvent.click(await screen.findByRole('button', { name: 'Back up now' }))
    expect(await screen.findByText('Backup done')).toBeInTheDocument()
    expect(await screen.findByText(/3 backups kept/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/backup/now', { method: 'POST' })
  })

  it('says nothing about another computer when copies are off', async () => {
    setup({ status: { ...base, other_computer: null } })
    await screen.findByText(/3 backups kept/)
    expect(screen.queryByText('Copy on another computer')).not.toBeInTheDocument()
  })

  it('shows when another computer last saved a copy', async () => {
    setup({ status: { ...base, other_computer: { last_saved_at: '2026-12-05T04:00:00+00:00', stale: false } } })
    expect(await screen.findByText('Copy on another computer')).toBeInTheDocument()
    expect(screen.getByText(/^Last saved/)).toBeInTheDocument()
    expect(screen.queryByText(/No new copy for over 2 days/)).not.toBeInTheDocument()
  })

  it('shows that no copy was saved yet', async () => {
    setup({ status: { ...base, other_computer: { last_saved_at: null, stale: false } } })
    expect(await screen.findByText(/No copy saved yet/)).toBeInTheDocument()
  })

  it('warns when the copy is overdue', async () => {
    setup({ status: { ...base, other_computer: { last_saved_at: '2026-12-01T04:00:00+00:00', stale: true } } })
    expect(await screen.findByText(/No new copy for over 2 days/)).toBeInTheDocument()
    expect(screen.getByText('Copy overdue')).toBeInTheDocument()
  })

  it('reports failure', async () => {
    setup({ status: base, now: {}, nowOk: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Backup failed (500)'))
  })

  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
  })
})
