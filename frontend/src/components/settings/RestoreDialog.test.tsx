import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupCard } from './BackupCard'
import { RestoreDialog } from './RestoreDialog'

const item = (name: string, kind: string) => ({
  name,
  path: `/b/${name}`,
  bytes: 2_097_152,
  created_at: '2026-12-05T03:00:00+07:00',
  kind,
})
const LIST = { backups: [item('fitbit-20261205-030000.db.gz', 'nightly'), item('fitbit-before-wipe-20261204-100000.db.gz', 'before-wipe')], backup_dir: '/b' }
const OK = {
  ok: true,
  refusal: null,
  refusal_kind: null,
  warning: null,
  taken_at: '2026-12-05T03:00:00+07:00',
  first_day: '2026-01-01',
  last_day: '2026-12-04',
  would_lose: { journal: 2, goals: 1, coach_notes: 0 },
  health_data_after: '2026-12-09',
}

function setup(check: unknown, opts: { restoreOk?: boolean } = {}) {
  const reload = vi.fn()
  const onGoToWipe = vi.fn()
  const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) => {
    if (url === '/api/backup/restorable') return { ok: true, json: async () => LIST }
    if (url === '/api/backup/restore/check') return { ok: true, json: async () => check }
    if (url === '/api/backup/restore')
      return opts.restoreOk === false
        ? { ok: false, status: 500, json: async () => ({ detail: 'The safety backup failed, so nothing was restored (disk full).' }) }
        : { ok: true, json: async () => ({ restored: 'x', taken_at: '2026-12-05T03:00:00+07:00', backup: 'fitbit-before-restore-20261213-100000.db.gz', backup_path: '/b/y' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RestoreDialog onClose={() => {}} onGoToWipe={onGoToWipe} reload={reload} />
    </QueryClientProvider>,
  )
  return { fetchMock, reload, onGoToWipe }
}

const restoreBtn = () => screen.getByRole('button', { name: 'Restore' })

async function pickFirstAndCheck() {
  fireEvent.click((await screen.findAllByRole('radio'))[0])
  fireEvent.click(screen.getByRole('button', { name: 'Check' }))
}

afterEach(() => vi.unstubAllGlobals())

describe('RestoreDialog', () => {
  it('lists backups with their kind; Check is off until one is chosen and Restore until it passes', async () => {
    setup(OK)
    expect(await screen.findByText('Before wipe')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled()
    expect(restoreBtn()).toHaveAttribute('aria-disabled', 'true')
    await pickFirstAndCheck()
    expect(await screen.findByText(/1 goal/)).toBeInTheDocument()
    expect(screen.getByText(/2 journal entries/)).toBeInTheDocument()
    expect(screen.getByText(/health data after 2026-12-09/)).toBeInTheDocument()
    expect(restoreBtn()).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('restores, shows the done message and reloads', async () => {
    const { fetchMock, reload } = setup(OK)
    await pickFirstAndCheck()
    await screen.findByText(/What you'd lose/)
    fireEvent.click(restoreBtn())
    expect(await screen.findByText(/Safety backup:/)).toBeInTheDocument()
    expect(screen.getByText(/fitbit-before-restore-20261213-100000/)).toBeInTheDocument()
    const sent = fetchMock.mock.calls.find((c) => c[0] === '/api/backup/restore')![1]!.body
    expect(JSON.parse(sent as string)).toEqual({ path: '/b/fitbit-20261205-030000.db.gz', accept_warning: false })
    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }))
    expect(reload).toHaveBeenCalled()
  })

  it('shows a refusal, with Go to Wipe data for a different account, and keeps Restore off', async () => {
    const { onGoToWipe } = setup({ ok: false, refusal: 'This backup belongs to a different Google account.', refusal_kind: 'different_account', warning: null })
    await pickFirstAndCheck()
    expect(await screen.findByText(/different Google account/)).toBeInTheDocument()
    expect(restoreBtn()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Go to Wipe data' }))
    expect(onGoToWipe).toHaveBeenCalled()
  })

  it('a refusal of another kind has no Wipe button', async () => {
    setup({ ok: false, refusal: 'That backup file is damaged.', refusal_kind: 'other', warning: null })
    await pickFirstAndCheck()
    expect(await screen.findByText(/damaged/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go to Wipe data' })).toBeNull()
  })

  it('needs the warning ticked before Restore works', async () => {
    const { fetchMock } = setup({ ...OK, warning: 'This backup was made before FitBit Port recorded whose data it is.' })
    await pickFirstAndCheck()
    expect(await screen.findByText(/made before FitBit Port recorded/)).toBeInTheDocument()
    expect(restoreBtn()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(restoreBtn())
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/backup/restore')).toBe(false)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(restoreBtn()).not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(restoreBtn())
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === '/api/backup/restore')).toBe(true))
    expect(JSON.parse(fetchMock.mock.calls.find((c) => c[0] === '/api/backup/restore')![1]!.body as string).accept_warning).toBe(true)
  })

  it('shows a failed restore and does not reload', async () => {
    const { reload } = setup(OK, { restoreOk: false })
    await pickFirstAndCheck()
    await screen.findByText(/What you'd lose/)
    fireEvent.click(restoreBtn())
    expect(await screen.findByText(/nothing was restored/)).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('BackupCard restore button', () => {
  it('opens the dialog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/backup/status') return { ok: true, json: async () => ({ dir: '/b', count: 1, last_backup_at: null, last_size_bytes: null }) }
        if (url === '/api/backup/restorable') return { ok: true, json: async () => LIST }
        return { ok: false, status: 404, json: async () => ({}) }
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <BackupCard />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Restore…' }))
    expect(await screen.findByRole('dialog', { name: 'Restore a backup' })).toBeInTheDocument()
  })
})
