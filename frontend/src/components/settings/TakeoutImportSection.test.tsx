import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TakeoutImportSection, newText, type TakeoutCheck, type TakeoutStatus, type TakeoutType } from './TakeoutImportSection'

const idle: TakeoutStatus = {
  running: false, phase: null, status: 'idle', files_done: 0, files_total: 0, fraction: 0,
  current_type: null, error: null, last_result: null,
}
const steps: TakeoutType = { type: 'steps', label: 'steps', first: '2026-09-19', last: '2026-12-13', new_days: 3, new_items: 0, items_are: null }
const sleep: TakeoutType = { type: 'sleep', label: 'sleep', first: '2026-09-18', last: '2026-12-13', new_days: 1, new_items: 1, items_are: 'sleeps' }
const old: TakeoutType = { ...steps, type: 'distance', label: 'distance', new_days: 0 }

const CHECK = (over: Partial<TakeoutCheck> = {}): TakeoutCheck => ({
  account: { result: 'match', how: 'id' }, files: 126, types: [steps, sleep, old], nothing_new: false, ...over,
})

type Opts = { check?: TakeoutCheck; status?: TakeoutStatus; pick?: { status?: number; body?: unknown }; importFails?: string }

function setup(o: Opts = {}, props: { disabledReason?: string | null } = {}) {
  const onGoToWipe = vi.fn()
  let status = o.status ?? idle
  const fetchMock = vi.fn(async (url: string, _init?: { method?: string; body?: string }) => {
    if (url === '/api/takeout/status') return { ok: true, json: async () => status }
    if (url === '/api/takeout/pick')
      return { ok: (o.pick?.status ?? 200) < 400, status: o.pick?.status ?? 200, json: async () => o.pick?.body ?? { paths: ['/d/takeout-1-001.zip'] } }
    if (url === '/api/takeout/check') return { ok: true, json: async () => o.check ?? CHECK() }
    if (url === '/api/takeout/import') {
      if (o.importFails) return { ok: false, status: 409, json: async () => ({ detail: o.importFails }) }
      status = { ...idle, running: true, status: 'running', phase: 'importing', files_total: 10, files_done: 4, fraction: 0.4, current_type: 'steps' }
      return { ok: true, json: async () => status }
    }
    if (url === '/api/takeout/stop') return { ok: true, json: async () => ({ result: 'stopping' }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TakeoutImportSection onGoToWipe={onGoToWipe} {...props} />
    </QueryClientProvider>,
  )
  return { fetchMock, onGoToWipe, client, setStatus: (next: TakeoutStatus) => { status = next } }
}

const bodyOf = (m: ReturnType<typeof setup>['fetchMock'], url: string) =>
  JSON.parse((m.mock.calls.filter((c) => c[0] === url).at(-1)?.[1] as { body: string }).body)
const choose = () => fireEvent.click(screen.getByRole('button', { name: 'Choose export…' }))

afterEach(() => vi.unstubAllGlobals())

describe('newText', () => {
  it('counts days, or the items of sleeps and workouts, and is null when nothing is new', () => {
    expect(newText(steps)).toBe('3 new days')
    expect(newText({ ...steps, new_days: 1 })).toBe('1 new day')
    expect(newText(sleep)).toBe('1 new sleep')
    expect(newText({ ...sleep, new_items: 2 })).toBe('2 new sleeps')
    expect(newText(old)).toBeNull()
  })
})

describe('TakeoutImportSection', () => {
  it('starts with the picker and nothing else', async () => {
    setup()
    expect(await screen.findByRole('button', { name: 'Choose export…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it('checks the chosen export and shows what it would add, then imports', async () => {
    const { fetchMock } = setup()
    choose()
    expect(await screen.findByText('What it would add')).toBeTruthy()
    expect(bodyOf(fetchMock, '/api/takeout/check')).toEqual({ paths: ['/d/takeout-1-001.zip'] })
    expect(screen.getByText('3 new days')).toBeTruthy()
    expect(screen.getByText('1 new sleep')).toBeTruthy()
    expect(screen.getByText('nothing new')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    expect(await screen.findByRole('progressbar')).toBeTruthy()
    expect(bodyOf(fetchMock, '/api/takeout/import')).toEqual({ paths: ['/d/takeout-1-001.zip'], confirmed_owner: false })
    expect(screen.getByText(/4 of 10 files · 40% · steps/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === '/api/takeout/stop')).toBe(true))
  })

  it('refuses a different account: no preview, no Import, and a way to Wipe data', async () => {
    const { onGoToWipe } = setup({
      check: CHECK({ account: { result: 'refused', how: 'id', message: 'That export is from a different Google account.' }, types: [], nothing_new: null }),
    })
    choose()
    expect(await screen.findByText(/different Google account/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
    expect(screen.queryByText('What it would add')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Go to Wipe data' }))
    expect(onGoToWipe).toHaveBeenCalled()
  })

  it('asks once when nothing can confirm the account: Import stays off until it is ticked', async () => {
    const { fetchMock } = setup({ check: CHECK({ account: { result: 'ask', how: 'nothing_to_compare', message: 'x' } }) })
    choose()
    const box = await screen.findByRole('checkbox', { name: /account connected now/ })
    const importBtn = screen.getByRole('button', { name: 'Import' })
    expect(importBtn.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(importBtn)
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/takeout/import')).toBe(false)
    fireEvent.click(box)
    expect(screen.getByRole('button', { name: 'Import' }).getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(bodyOf(fetchMock, '/api/takeout/import').confirmed_owner).toBe(true))
  })

  it('says so, and offers no Import, when the export has nothing new', async () => {
    setup({ check: CHECK({ nothing_new: true, types: [old] }) })
    choose()
    expect(await screen.findByText(/nothing the app doesn't already have/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull()
  })

  it('shows a running import after a reload, with Stop and no picker', async () => {
    setup({ status: { ...idle, running: true, status: 'running', phase: 'importing', files_total: 20, files_done: 5, fraction: 0.25, current_type: 'heart rate' } })
    expect(await screen.findByRole('progressbar')).toBeTruthy()
    expect(screen.getByText(/5 of 20 files · 25% · heart rate/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Choose export…' })).toBeNull()
  })

  it('says a safety backup comes first while it makes one', async () => {
    setup({ status: { ...idle, running: true, status: 'running', phase: 'backup' } })
    expect(await screen.findByText(/safety backup first/)).toBeTruthy()
  })

  it('shows what was added when an import it watched finishes, and refreshes the data', async () => {
    const { client, setStatus } = setup()
    const refresh = vi.spyOn(client, 'invalidateQueries')
    choose()
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }))
    await screen.findByRole('progressbar')
    const done = {
      ...idle, status: 'done', fraction: 1,
      last_result: { lines: ['3 days of steps', '1 sleep'], types: [], finished_at: '2026-12-13T10:00:00Z' },
    } satisfies TakeoutStatus
    setStatus(done)
    client.setQueryData(['takeout-status'], done)
    expect(await screen.findByText(/Done\. Added: 3 days of steps, 1 sleep\./)).toBeTruthy()
    expect(screen.getByText('Imported')).toBeTruthy()
    await waitFor(() => expect(refresh).toHaveBeenCalledWith())
  })

  it('reports a stop and a failure', async () => {
    const { client } = setup()
    choose()
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }))
    await screen.findByRole('progressbar')
    client.setQueryData(['takeout-status'], { ...idle, status: 'stopped', last_result: { lines: ['3 days of steps'], types: [], finished_at: 'x' } })
    expect(await screen.findByText(/Stopped\. Added so far: 3 days of steps\./)).toBeTruthy()
    client.setQueryData(['takeout-status'], { ...idle, status: 'failed', error: 'The safety backup failed, so nothing was imported (disk full).' })
    expect(await screen.findByText(/safety backup failed, so nothing was imported/)).toBeTruthy()
  })

  it('shows the server message when the import is refused', async () => {
    setup({ importFails: 'Confirm that this export is from the account connected now.' })
    choose()
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }))
    expect(await screen.findByText(/Confirm that this export/)).toBeTruthy()
  })

  it('falls back to typing a path when no picker exists', async () => {
    const { fetchMock } = setup({ pick: { status: 501, body: { detail: 'No file picker is available here. Type the path instead.' } } })
    choose()
    const box = await screen.findByLabelText(/Type the path/)
    fireEvent.change(box, { target: { value: '/d/a.zip\n/d/b.zip\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    await waitFor(() => expect(bodyOf(fetchMock, '/api/takeout/check')).toEqual({ paths: ['/d/a.zip', '/d/b.zip'] }))
  })

  it('does nothing when the picker is cancelled', async () => {
    const { fetchMock } = setup({ pick: { body: { cancelled: true } } })
    choose()
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === '/api/takeout/pick')).toBe(true))
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/takeout/check')).toBe(false)
  })

  it('is off in demo mode, with the reason, and asks the server nothing', async () => {
    const { fetchMock } = setup({}, { disabledReason: 'Not available in demo mode' })
    const btn = await screen.findByRole('button', { name: 'Choose export…' })
    expect(btn.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(btn)
    expect(fetchMock.mock.calls.filter((c) => c[0] !== '/api/app-info').length).toBe(0)
  })
})
