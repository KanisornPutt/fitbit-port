import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeLogSize, LogsCard, type LogsInfo } from './LogsCard'

const info: LogsInfo = {
  path: '/home/u/fitbit-port/backend/data/logs',
  total_bytes: 1_258_291,
  files: [
    { name: 'backend.log', bytes: 1_000_000, modified: '2026-12-12T09:00:00+07:00' },
    { name: 'backend.log.1', bytes: 250_000, modified: '2026-12-11T09:00:00+07:00' },
    { name: 'mcp.log', bytes: 8_291, modified: '2026-12-12T08:00:00+07:00' },
  ],
  can_reveal: true,
  reveal_unavailable_reason: null,
}
const empty: LogsInfo = { ...info, total_bytes: 0, files: [] }

function setup(opts: { info?: LogsInfo; revealStatus?: number } = {}) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === '/api/logs') return { ok: true, json: async () => opts.info ?? info }
    if (url === '/api/logs/delete-all') return { ok: true, json: async () => empty }
    if (url === '/api/logs/reveal') {
      if (opts.revealStatus) return { ok: false, status: opts.revealStatus, json: async () => ({ detail: 'No file manager here.' }) }
      return { ok: true, json: async () => ({ opened: info.path }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <LogsCard />
    </QueryClientProvider>,
  )
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('describeLogSize', () => {
  it('sums the files', () => expect(describeLogSize(info)).toBe('1.2 MB in 3 files'))
  it('says when there are none', () => expect(describeLogSize(empty)).toBe('No logs yet'))
})

describe('LogsCard', () => {
  it('shows the folder and the size', async () => {
    setup()
    expect(await screen.findByText(info.path)).toBeInTheDocument()
    expect(screen.getByText('1.2 MB in 3 files')).toBeInTheDocument()
  })

  it('copies the path and says so', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    setup()
    await screen.findByText(info.path)
    fireEvent.click(screen.getByRole('button', { name: 'Copy path' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(info.path)
  })

  it('opens the folder', async () => {
    const fetchMock = setup()
    await screen.findByText(info.path)
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/logs/reveal', { method: 'POST' }))
  })

  it('explains why Show in folder is off where there is no file manager', async () => {
    const fetchMock = setup({ info: { ...info, can_reveal: false, reveal_unavailable_reason: 'No file manager here (Docker).' } })
    await screen.findByText(info.path)
    const btn = screen.getByRole('button', { name: 'Show in folder' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('tooltip')).toHaveTextContent('No file manager here (Docker).')
    fireEvent.click(btn)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/logs/reveal', expect.anything())
  })

  it('shows the reveal error', async () => {
    setup({ revealStatus: 501 })
    await screen.findByText(info.path)
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No file manager here.')
  })

  it('deletes all logs after confirming, then shows the new size', async () => {
    const fetchMock = setup()
    await screen.findByText(info.path)
    fireEvent.click(screen.getByRole('button', { name: 'Delete all logs' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent("This can't be undone.")
    expect(fetchMock).not.toHaveBeenCalledWith('/api/logs/delete-all', expect.anything())
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete all logs' }).at(-1)!)
    expect(await screen.findByText('Logs deleted')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('No logs yet')).toBeInTheDocument()
  })

  it('cancel closes the dialog without deleting', async () => {
    const fetchMock = setup()
    await screen.findByText(info.path)
    fireEvent.click(screen.getByRole('button', { name: 'Delete all logs' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/logs/delete-all', expect.anything())
  })

  it('with no logs, Delete is off and says why', async () => {
    setup({ info: empty })
    expect(await screen.findByText('No logs yet')).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Delete all logs' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('tooltip')).toHaveTextContent('There are no logs to delete.')
    fireEvent.click(btn)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
