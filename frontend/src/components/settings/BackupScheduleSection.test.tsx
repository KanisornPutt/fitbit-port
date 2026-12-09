import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupCard } from './BackupCard'

const sched = { auto: true, time: '00:00', catch_up: true, warn_stale: true }
const old = new Date(Date.now() - 4 * 86_400_000).toISOString()
const recent = new Date(Date.now() - 3_600_000).toISOString()

function setup(status: Record<string, unknown>, putOk = true) {
  let current = status
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/backup/status') return { ok: true, json: async () => current }
    if (url === '/api/backup/schedule' && init?.method === 'PUT') {
      if (!putOk) return { ok: false, status: 500, json: async () => ({ detail: 'Disk is read-only.' }) }
      const next = { ...(current.schedule as object), ...JSON.parse(init.body!) }
      current = { ...current, schedule: next, stale: next.auto && next.warn_stale ? current.stale : false }
      return { ok: true, json: async () => next }
    }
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
const base = { dir: '/b', count: 3, last_backup_at: recent, last_size_bytes: 1000, schedule: sched, stale: false }
const puts = (m: ReturnType<typeof vi.fn>) => m.mock.calls.filter((c) => c[1]?.method === 'PUT')

afterEach(() => vi.unstubAllGlobals())

describe('BackupScheduleSection', () => {
  it('renders the defaults and the sentence', async () => {
    setup(base)
    expect(await screen.findByRole('switch', { name: 'Back up automatically' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: /Catch up/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: /Warn me/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Time')).toHaveValue('00:00')
    expect(screen.getByText(/saved automatically every day at .*or as soon as the app is running/)).toBeInTheDocument()
    expect(screen.queryByText('Backup overdue')).not.toBeInTheDocument()
  })

  it('greys the others out when auto is off, with the reason, and does not call the API', async () => {
    const fetchMock = setup(base)
    fireEvent.click(await screen.findByRole('switch', { name: 'Back up automatically' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Back up automatically' })).toHaveAttribute('aria-checked', 'false'))
    expect(puts(fetchMock)).toHaveLength(1)
    expect(JSON.parse(puts(fetchMock)[0][1].body)).toEqual({ auto: false })
    const catchUp = screen.getByRole('switch', { name: /Catch up/ })
    expect(catchUp).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getAllByRole('tooltip').filter((t) => t.textContent === 'Turn on automatic backups first.')).toHaveLength(3)
    fireEvent.click(catchUp)
    fireEvent.click(screen.getByRole('switch', { name: /Warn me/ }))
    const time = screen.getByLabelText('Time')
    expect(time).toHaveAttribute('readonly')
    fireEvent.change(time, { target: { value: '05:00' } })
    expect(puts(fetchMock)).toHaveLength(1)
    expect(screen.getByText(/Automatic backups are off/)).toBeInTheDocument()
  })

  it('saves a changed time', async () => {
    const fetchMock = setup(base)
    fireEvent.change(await screen.findByLabelText('Time'), { target: { value: '07:30' } })
    await waitFor(() => expect(puts(fetchMock)).toHaveLength(1))
    expect(JSON.parse(puts(fetchMock)[0][1].body)).toEqual({ time: '07:30' })
    await waitFor(() => expect(screen.getByLabelText('Time')).toHaveValue('07:30'))
  })

  it('puts the old value back and explains when saving fails', async () => {
    setup(base, false)
    fireEvent.click(await screen.findByRole('switch', { name: /Catch up/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk is read-only. The setting is back to what it was.')
    expect(screen.getByRole('switch', { name: /Catch up/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('shows the overdue pill and line only when the server says stale', async () => {
    setup({ ...base, last_backup_at: old, stale: true })
    expect(await screen.findByText('Backup overdue')).toBeInTheDocument()
    expect(screen.getByText('Your last backup was 4 days ago.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeInTheDocument()
  })

  it('hides the overdue pill at once when auto goes off', async () => {
    setup({ ...base, last_backup_at: old, stale: true })
    expect(await screen.findByText('Backup overdue')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'Back up automatically' }))
    await waitFor(() => expect(screen.queryByText('Backup overdue')).not.toBeInTheDocument())
    expect(screen.queryByText(/Your last backup was/)).not.toBeInTheDocument()
  })
})
