import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionCard } from './ConnectionCard'
import { WipeCard } from './WipeCard'

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

afterEach(() => vi.unstubAllGlobals())

describe('WipeCard', () => {
  it('keeps the confirm button disabled until WIPE is typed exactly', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    wrap(<WipeCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Wipe data…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Wipe all data?' })
    expect(dialog).toHaveTextContent('What goes')
    expect(dialog).toHaveTextContent('What stays')
    const confirm = screen.getByRole('button', { name: 'Wipe data' })
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    const input = screen.getByLabelText(/Type WIPE to confirm/)
    fireEvent.change(input, { target: { value: 'wipe' } })
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(confirm)
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'WIPE' } })
    expect(confirm).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('wipes, then shows the backup name and refreshes the caches', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ backup: 'fitbit-before-wipe-20261213-120000.db.gz', backup_path: '/x', vacuumed: true, revoked: true }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    wrap(<WipeCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Wipe data…' }))
    fireEvent.change(await screen.findByLabelText(/Type WIPE to confirm/), { target: { value: 'WIPE' } })
    fireEvent.click(screen.getByRole('button', { name: 'Wipe data' }))
    expect(await screen.findByText(/fitbit-before-wipe-20261213-120000\.db\.gz/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/data/wipe')
    expect(JSON.parse(String(init?.body))).toEqual({ confirm: 'WIPE' })
  })

  it('shows the error inside the dialog when the wipe is refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ detail: 'The safety backup failed, so nothing was wiped.' }) })))
    wrap(<WipeCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Wipe data…' }))
    fireEvent.change(await screen.findByLabelText(/Type WIPE to confirm/), { target: { value: 'WIPE' } })
    fireEvent.click(screen.getByRole('button', { name: 'Wipe data' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was wiped')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('ConnectionCard disconnect', () => {
  it('confirms, then posts to /auth/disconnect', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({ connected: false, revoked: true }) }))
    vi.stubGlobal('fetch', fetchMock)
    wrap(<ConnectionCard state={{ kind: 'ok', ageDays: 1, daysLeft: 6 }} loading={false} accountKnown />)
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(fetchMock.mock.calls.filter((c) => c[0] !== '/api/app-info')).toHaveLength(0)
    await screen.findByRole('dialog', { name: 'Disconnect Google Health?' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' }).at(-1)!)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/auth/disconnect', { method: 'POST' }))
  })

  it('has no Disconnect when not connected, and tells first run from disconnected', () => {
    const { unmount } = wrap(<ConnectionCard state={{ kind: 'disconnected' }} loading={false} accountKnown={false} />)
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    expect(screen.getByText(/no data yet/i)).toBeInTheDocument()
    unmount()
    wrap(<ConnectionCard state={{ kind: 'disconnected' }} loading={false} accountKnown />)
    expect(screen.getByText(/Your data is kept/i)).toBeInTheDocument()
  })
})
