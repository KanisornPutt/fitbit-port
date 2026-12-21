import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupFolderRow } from './BackupFolderRow'
import { ConnectionCard } from './ConnectionCard'
import { LogsCard } from './LogsCard'
import { MinuteDetailSection } from './MinuteDetailSection'
import { RestoreDialog } from './RestoreDialog'
import { ServiceSwitch } from './ServiceSwitch'
import { TakeoutImportSection } from './TakeoutImportSection'

type Handler = (url: string, init?: RequestInit) => unknown
function mock(mode: 'server' | 'local', extra: Handler = () => undefined) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const r = extra(url, init) as { status?: number; body?: unknown } | undefined
    if (r) return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.body ?? {} }
    if (url === '/api/app-info') return { ok: true, status: 200, json: async () => ({ deploy_mode: mode, version: '0.14.0' }) }
    if (url === '/api/backup/folder')
      return { ok: true, status: 200, json: async () => ({ path: '/data/backups', default_path: '/data/backups', status: 'default', is_default: true, chosen_path: null, older_backups: null }) }
    if (url === '/api/backup/restorable') return { ok: true, status: 200, json: async () => ({ backups: [], backup_dir: '/data/backups' }) }
    if (url === '/api/logs')
      return { ok: true, status: 200, json: async () => ({ path: '/data/logs', total_bytes: 10, files: [], can_reveal: true, reveal_unavailable_reason: null }) }
    if (url === '/api/takeout/status')
      return { ok: true, status: 200, json: async () => ({ running: false, phase: null, status: 'idle', files_done: 0, files_total: 0, fraction: 0, current_type: null, error: null, last_result: null }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fn)
  return fn
}
const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>)
const calls = (fn: ReturnType<typeof mock>, url: string) => fn.mock.calls.filter((c) => c[0] === url)
const file = (name: string) => new File(['abc'], name)
afterEach(() => vi.unstubAllGlobals())

describe('server mode hides desktop-only controls', () => {
  it('the background-service switch', async () => {
    const fn = mock('server')
    wrap(<ServiceSwitch stopping={false} onStopping={() => {}} />)
    await waitFor(() => expect(calls(fn, '/api/app-info')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('backup folder choosing, but still shows where backups are', async () => {
    mock('server')
    wrap(<BackupFolderRow status={{ dir: '/x' } as never} />)
    expect(await screen.findByText('/data/backups')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull()
  })

  it('Show in folder on the logs card', async () => {
    mock('server')
    wrap(<LogsCard />)
    expect(await screen.findByText('/data/logs')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy path' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull()
  })

  it('the minute-detail file picker, offering a typed path instead', async () => {
    mock('server', (url) =>
      url === '/api/backup/minute-detail'
        ? { body: { cutoff_applied: '2025-12-01', minute_detail_since: '2023-03-04', db_bytes: 1, approximate: true, choices: [], kept_backups: [], restorable_backups: [], backup_dir: '/b' } }
        : undefined,
    )
    wrap(<MinuteDetailSection />)
    expect(await screen.findByLabelText('Backup file path')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose a backup file…' })).toBeNull()
  })

  it('local mode keeps all of them', async () => {
    mock('local')
    wrap(
      <>
        <ServiceSwitch stopping={false} onStopping={() => {}} />
        <BackupFolderRow status={{ dir: '/x' } as never} />
      </>,
    )
    expect(await screen.findByRole('button', { name: 'Change…' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show in folder' })).toBeInTheDocument()
  })

  it('Connection card says Running on a server (only in server mode)', async () => {
    mock('server')
    const { unmount } = wrap(<ConnectionCard state={{ kind: 'ok', ageDays: 1, daysLeft: 6 }} loading={false} />)
    expect(await screen.findByText('Running on a server')).toBeInTheDocument()
    unmount()
    mock('local')
    wrap(<ConnectionCard state={{ kind: 'ok', ageDays: 1, daysLeft: 6 }} loading={false} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText('Running on a server')).toBeNull()
  })
})

describe('server mode uploads', () => {
  it('restore: uploads the raw file, then runs the check with the returned path', async () => {
    const fn = mock('server', (url) => {
      if (url.startsWith('/api/backup/restore/upload')) return { body: { path: '/data/uploads/restore.db' } }
      if (url === '/api/backup/restore/check')
        return { body: { ok: true, refusal: null, refusal_kind: null, warning: null, taken_at: '2026-12-01T10:00:00Z', would_lose: {} } }
      return undefined
    })
    wrap(<RestoreDialog onClose={() => {}} />)
    const input = (await screen.findByLabelText(/upload a backup file/i)) as HTMLInputElement
    expect(input.accept).toBe('.db,.gz')
    expect(screen.queryByRole('button', { name: 'Choose file…' })).toBeNull()
    fireEvent.change(input, { target: { files: [file('my backup.db.gz')] } })
    await screen.findByText('This backup')
    const up = calls(fn, '/api/backup/restore/upload?name=my%20backup.db.gz')[0]
    expect(up[1]?.method).toBe('POST')
    expect(up[1]?.body).toBeInstanceOf(File)
    expect(JSON.parse(calls(fn, '/api/backup/restore/check')[0][1]!.body as string)).toEqual({ path: '/data/uploads/restore.db' })
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument()
  })

  it('restore: shows Uploading… and the 413 message', async () => {
    let release!: () => void
    mock('server', (url) => {
      if (url.startsWith('/api/backup/restore/upload')) return new Promise<void>((r) => (release = r)).then(() => ({ status: 413, body: {} }))
      return undefined
    })
    // the handler returns a promise; unwrap it
    const fn = vi.fn(async (url: string) => {
      if (url.startsWith('/api/backup/restore/upload')) {
        await new Promise<void>((r) => (release = r))
        return { ok: false, status: 413, json: async () => ({}) }
      }
      if (url === '/api/app-info') return { ok: true, status: 200, json: async () => ({ deploy_mode: 'server' }) }
      if (url === '/api/backup/restorable') return { ok: true, status: 200, json: async () => ({ backups: [], backup_dir: '/b' }) }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fn)
    wrap(<RestoreDialog onClose={() => {}} />)
    fireEvent.change(await screen.findByLabelText(/upload a backup file/i), { target: { files: [file('a.db')] } })
    expect(await screen.findByText('Uploading…')).toBeInTheDocument()
    release()
    expect(await screen.findByText('This file is bigger than the server accepts.')).toBeInTheDocument()
  })

  it('takeout: replaces the picker with a .zip upload, then checks the returned paths', async () => {
    const fn = mock('server', (url) => {
      if (url.startsWith('/api/takeout/upload')) return { body: { paths: ['/data/uploads/takeout.zip'] } }
      if (url === '/api/takeout/check')
        return { body: { account: { result: 'match', how: 'id' }, files: 3, types: [], nothing_new: true } }
      return undefined
    })
    wrap(<TakeoutImportSection />)
    const input = (await screen.findByLabelText(/upload the export/i)) as HTMLInputElement
    expect(input.accept).toBe('.zip')
    expect(screen.queryByRole('button', { name: 'Choose export…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Choose a folder instead' })).toBeNull()
    fireEvent.change(input, { target: { files: [file('takeout.zip')] } })
    await screen.findByText(/nothing the app doesn't already have/)
    expect(calls(fn, '/api/takeout/upload?name=takeout.zip')).toHaveLength(1)
    expect(JSON.parse(calls(fn, '/api/takeout/check')[0][1]!.body as string)).toEqual({ paths: ['/data/uploads/takeout.zip'] })
  })

  it('takeout: a 413 says the file is too big', async () => {
    mock('server', (url) => (url.startsWith('/api/takeout/upload') ? { status: 413 } : undefined))
    wrap(<TakeoutImportSection />)
    fireEvent.change(await screen.findByLabelText(/upload the export/i), { target: { files: [file('big.zip')] } })
    expect(await screen.findByText('This file is bigger than the server accepts.')).toBeInTheDocument()
  })
})
