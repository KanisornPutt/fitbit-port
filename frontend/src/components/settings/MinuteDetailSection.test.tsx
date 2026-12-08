import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinuteDetailSection } from './MinuteDetailSection'

const choices = [1, 2, 3, 4, 5].map((y) => ({
  years: y,
  cutoff: `${2026 - y}-12-01`,
  rows: y <= 2 ? 1000 * (6 - y) : 0,
  approx_bytes_freed: y <= 2 ? (6 - y) * 2 * 1024 * 1024 : 0,
}))
const detail = {
  cutoff_applied: null,
  minute_detail_since: '2023-03-04',
  db_bytes: 30 * 1024 * 1024,
  approximate: true,
  choices,
  kept_backups: [],
  backup_dir: '/home/me/.local/share/fitbit-port/backups',
}
const BACKUP = '/home/me/.local/share/fitbit-port/backups/fitbit-before-freeing-20261209-031502.db.gz'

type Opts = { freeOk?: boolean; nothing?: boolean; revealStatus?: number }

function setup(opts: Opts = {}) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/api/backup/minute-detail/free') {
      if (opts.freeOk === false) return { ok: false, status: 500, json: async () => ({ detail: 'nothing was removed: disk full' }) }
      if (opts.nothing) return { ok: true, json: async () => ({ removed: {}, nothing_to_free: true }) }
      return {
        ok: true,
        json: async () => ({ removed: {}, nothing_to_free: false, backup: BACKUP, bytes_before: 31457280, bytes_after: 20971520, vacuumed: true, committed: true }),
      }
    }
    if (url === '/api/backup/reveal')
      return opts.revealStatus
        ? { ok: false, status: opts.revealStatus, json: async () => ({ detail: "Can't open a file manager here." }) }
        : { ok: true, json: async () => ({}) }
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

const freeCalls = (m: ReturnType<typeof setup>) => m.mock.calls.filter(([u]) => u === '/api/backup/minute-detail/free')

afterEach(() => vi.unstubAllGlobals())

describe('MinuteDetailSection', () => {
  it('shows size, start month, the period picker and the offer', async () => {
    setup()
    expect(await screen.findByText('30.0 MB')).toBeInTheDocument()
    expect(screen.getByText('Mar 2023')).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(5)
    expect(screen.getByText(/10\.0 MB/, { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Free up 10\.0 MB/ })).toBeEnabled()
    expect(screen.getByText(/Nothing is ever removed automatically/)).toBeInTheDocument()
  })

  it('disables the button when nothing is that old', async () => {
    setup()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '4' } })
    expect(screen.getByText(/there's nothing to free/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Free up space…' })).toBeDisabled()
  })

  it('gates "Back up and remove" behind the checkbox, then runs and shows the done banner', async () => {
    const m = setup()
    fireEvent.click(await screen.findByRole('button', { name: /Free up 10\.0 MB/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(dialog).toHaveTextContent('kept forever')
    expect(dialog).toHaveTextContent('not cloud storage'.replace('not', 'Not'))
    const go = screen.getByRole('button', { name: 'Back up and remove' })
    expect(go).toBeDisabled()
    fireEvent.click(go)
    expect(freeCalls(m)).toHaveLength(0)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(go).toBeEnabled()
    fireEvent.click(go)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(m).toHaveBeenCalledWith('/api/backup/minute-detail/free', expect.objectContaining({ method: 'POST', body: JSON.stringify({ years: 1 }) }))
    const banner = await screen.findByText(/Done: 30\.0 MB → 20\.0 MB/)
    expect(banner).toBeInTheDocument()
    expect(screen.getByText(BACKUP)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show in folder' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy path' })).toBeInTheDocument()
  })

  it('Esc closes the dialog without calling the API', async () => {
    const m = setup()
    fireEvent.click(await screen.findByRole('button', { name: /Free up 10\.0 MB/ }))
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(freeCalls(m)).toHaveLength(0)
  })

  it('shows the API error in the dialog when the backup fails', async () => {
    setup({ freeOk: false })
    fireEvent.click(await screen.findByRole('button', { name: /Free up 10\.0 MB/ }))
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Back up and remove' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was removed: disk full')
  })

  it('reports a server "nothing to free" answer without a done banner', async () => {
    setup({ nothing: true })
    fireEvent.click(await screen.findByRole('button', { name: /Free up 10\.0 MB/ }))
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Back up and remove' }))
    expect(await screen.findByText(/no backup was made/)).toBeInTheDocument()
    expect(screen.queryByText(/Done:/)).not.toBeInTheDocument()
  })

  it('shows the reveal error message (501)', async () => {
    setup({ revealStatus: 501 })
    fireEvent.click(await screen.findByRole('button', { name: /Free up 10\.0 MB/ }))
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Back up and remove' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Show in folder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't open a file manager here.")
  })
})
