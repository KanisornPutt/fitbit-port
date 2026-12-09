import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackupFolderRow } from './BackupFolderRow'

const status = { dir: '/home/u/backups', count: 3, last_backup_at: null, last_size_bytes: null }
const info = {
  path: '/home/u/backups',
  default_path: '/home/u/backups',
  status: 'default',
  is_default: true,
  chosen_path: null,
  older_backups: null,
}

type Opts = { info?: object; pickStatus?: number; picked?: object; existing?: { count: number; bytes: number }; warning?: string; checkOk?: boolean }

function setup(opts: Opts = {}) {
  const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) => {
    if (url === '/api/backup/folder') return { ok: true, json: async () => opts.info ?? info }
    if (url === '/api/backup/folder/pick') {
      if (opts.pickStatus) return { ok: false, status: opts.pickStatus, json: async () => ({ detail: 'No folder picker is available here. Type the path instead.' }) }
      return { ok: true, json: async () => opts.picked ?? { path: '/mnt/usb/bk' } }
    }
    if (url === '/api/backup/folder/check') {
      if (opts.checkOk === false) return { ok: true, json: async () => ({ ok: false, error: 'Choose a folder outside the app\'s own folder.' }) }
      return {
        ok: true,
        json: async () => ({ ok: true, path: '/mnt/usb/bk', warning: opts.warning, existing_backups: opts.existing ?? { count: 0, bytes: 0 } }),
      }
    }
    if (url === '/api/backup/folder/apply' || url === '/api/backup/folder/reset') return { ok: true, json: async () => ({ ok: true }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <BackupFolderRow status={status} />
    </QueryClientProvider>,
  )
  return fetchMock
}

const applyCalls = (m: ReturnType<typeof setup>) => m.mock.calls.filter(([u]) => String(u).includes('/folder/apply') || String(u).includes('/folder/reset'))

async function openMoveDialog(m: ReturnType<typeof setup>) {
  fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
  const dialog = await screen.findByRole('dialog')
  expect(applyCalls(m)).toHaveLength(0)
  return dialog
}

afterEach(() => vi.unstubAllGlobals())

describe('BackupFolderRow', () => {
  it('shows the path and no reset button for the default folder', async () => {
    setup()
    expect(await screen.findByText('/home/u/backups')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset to default' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show in folder' })).toBeInTheDocument()
  })

  it('warns when the chosen folder is missing, and offers reset', async () => {
    setup({ info: { ...info, status: 'chosen_missing', is_default: false, chosen_path: '/mnt/usb/bk' } })
    expect(await screen.findByText(/isn't available \(drive unplugged\?\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset to default' })).toBeInTheDocument()
  })

  it('notes older backups left behind', async () => {
    setup({ info: { ...info, status: 'chosen', is_default: false, older_backups: { dir: '/old/dir', count: 2, bytes: 5 } } })
    expect(await screen.findByText(/2 older backups remain in/)).toBeInTheDocument()
    expect(screen.getByText('/old/dir')).toBeInTheDocument()
  })

  it('applies directly with move:false when there is nothing to move', async () => {
    const m = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(applyCalls(m)).toHaveLength(1))
    expect(JSON.parse(applyCalls(m)[0][1]?.body ?? "")).toEqual({ path: '/mnt/usb/bk', move: false })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows a cloud warning', async () => {
    setup({ warning: 'This looks like a cloud-synced folder.' })
    fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
    expect(await screen.findByText(/cloud-synced/)).toBeInTheDocument()
  })

  it('opens the move dialog with neither button focused or primary; title has focus', async () => {
    const m = setup({ existing: { count: 3, bytes: 4 * 1024 * 1024 } })
    const dialog = await openMoveDialog(m)
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    const title = screen.getByRole('heading', { name: 'Move your 3 existing backups (4.0 MB) to the new folder?' })
    expect(title).toHaveFocus()
    const move = screen.getByRole('button', { name: 'Move them' })
    const leave = screen.getByRole('button', { name: 'Leave them where they are' })
    expect(move).not.toHaveFocus()
    expect(leave).not.toHaveFocus()
    expect(move.className).toBe(leave.className)
  })

  it('Esc, backdrop and ✕ close it with no API call', async () => {
    const m = setup({ existing: { count: 1, bytes: 10 } })
    let dialog = await openMoveDialog(m)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change…' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.mouseDown(dialog.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change…' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(applyCalls(m)).toHaveLength(0)
  })

  it.each([
    ['Move them', true],
    ['Leave them where they are', false],
  ])('%s applies with move=%s', async (label, move) => {
    const m = setup({ existing: { count: 2, bytes: 10 } })
    await openMoveDialog(m)
    fireEvent.click(screen.getByRole('button', { name: label }))
    await waitFor(() => expect(applyCalls(m)).toHaveLength(1))
    expect(JSON.parse(applyCalls(m)[0][1]?.body ?? "")).toEqual({ path: '/mnt/usb/bk', move })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('Reset to default checks the default path and calls reset with the flag', async () => {
    const m = setup({ info: { ...info, status: 'chosen', is_default: false, path: '/mnt/usb/bk' }, existing: { count: 1, bytes: 1 } })
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to default' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Move them' }))
    await waitFor(() => expect(applyCalls(m)).toHaveLength(1))
    expect(applyCalls(m)[0][0]).toBe('/api/backup/folder/reset')
    expect(JSON.parse(applyCalls(m)[0][1]?.body ?? "")).toEqual({ move: true })
  })

  it('falls back to a text field when there is no picker (501)', async () => {
    const m = setup({ pickStatus: 501 })
    fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
    const field = await screen.findByLabelText('Folder path')
    fireEvent.change(field, { target: { value: '/mnt/usb/bk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    await waitFor(() => expect(applyCalls(m)).toHaveLength(1))
  })

  it('shows the validation error and changes nothing', async () => {
    const m = setup({ checkOk: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
    expect(await screen.findByText(/outside the app's own folder/)).toBeInTheDocument()
    expect(applyCalls(m)).toHaveLength(0)
  })

  it('does nothing when the picker is cancelled', async () => {
    const m = setup({ picked: { cancelled: true } })
    fireEvent.click(await screen.findByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(m.mock.calls.some(([u]) => u === '/api/backup/folder/pick')).toBe(true))
    expect(m.mock.calls.some(([u]) => u === '/api/backup/folder/check')).toBe(false)
  })
})
