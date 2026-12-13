import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryCard, allDays, lookbackStart, parseLookback, recentRepair, type SyncHistory } from './HistoryCard'

const idle: SyncHistory = {
  lookback_days: 90,
  start_date: '2026-09-11',
  earliest_data_date: '2026-09-18',
  running: false,
  status: 'idle',
  progress: { done_types: 0, total_types: 0, fraction: 0 },
  types: [],
  last_result: null,
  last_fetch: null,
  data_from: { minute: null, daily: null },
}

type Opts = { demo?: boolean; post?: { ok: boolean; status?: number; body?: unknown }; onGoToWipe?: () => void }

function setup(get: SyncHistory, { demo = false, post = { ok: true }, onGoToWipe }: Opts = {}) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/service')
      return demo
        ? { ok: false, status: 404, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ state: 'on', running: true, served_by_service: false }) }
    if (url === '/sync/history/lookback' && init?.method === 'PUT')
      return { ok: true, json: async () => ({ ...get, lookback_days: JSON.parse(init.body!).days }) }
    if (url === '/sync/history/fetch' && init?.method === 'POST')
      return { ok: post.ok, status: post.status ?? 202, json: async () => post.body ?? { status: 'started' } }
    if (url === '/sync/history/stop' && init?.method === 'POST')
      return { ok: true, json: async () => ({ status: 'stopping' }) }
    if (url === '/sync/history') return { ok: true, json: async () => ({ ...get }) }
    if (url === '/api/takeout/status')
      return { ok: true, json: async () => ({ running: false, phase: null, status: 'idle', files_done: 0, files_total: 0, fraction: 0, current_type: null, error: null, last_result: null }) }
    if (url === '/api/takeout/pick') return { ok: true, json: async () => ({ paths: ['/d/takeout.zip'] }) }
    if (url === '/api/takeout/check')
      return { ok: true, json: async () => ({ account: { result: 'refused', how: 'id', message: 'That export is from a different Google account.' }, files: 3, types: [], nothing_new: null }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <HistoryCard onGoToWipe={onGoToWipe} />
    </QueryClientProvider>,
  )
  return fetchMock
}

const field = async () => {
  const el = (await screen.findByLabelText(/Look back/)) as HTMLInputElement
  await waitFor(() => expect(el.value).not.toBe(''))
  return el
}
const putCalls = (m: ReturnType<typeof setup>) => m.mock.calls.filter((c) => c[1]?.method === 'PUT')

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 10, 15, 0) }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('date helpers', () => {
  it('counts today as day 0', () => {
    expect(lookbackStart(0)).toBe('Dec 10, 2026')
    expect(lookbackStart(365)).toBe('Dec 10, 2025')
    expect(lookbackStart(90)).toBe('Sep 11, 2026')
  })
  it('All is days since the earliest data, or 3650 without one', () => {
    expect(allDays('2026-09-18')).toBe(83)
    expect(allDays(null)).toBe(3650)
    expect(allDays('2000-01-01')).toBe(3650)
  })
  it('accepts only whole numbers from 1 to 3650', () => {
    expect(parseLookback('1')).toBe(1)
    expect(parseLookback('3650')).toBe(3650)
    for (const bad of ['0', '3651', '', '-5', '1.5', 'abc']) expect(parseLookback(bad)).toBeNull()
  })
})

describe('HistoryCard', () => {
  it('shows the API value and the live "From" date', async () => {
    setup(idle)
    expect((await field()).value).toBe('90')
    expect(screen.getByText('Sep 11, 2026')).toBeInTheDocument()
    fireEvent.change(await field(), { target: { value: '365' } })
    expect(screen.getByText('Dec 10, 2025')).toBeInTheDocument()
    expect(screen.getByText(/never deletes anything/)).toBeInTheDocument()
    expect(screen.getByText(/Free up space/)).toBeInTheDocument()
  })

  it('saves on blur with a PUT', async () => {
    const m = setup(idle)
    fireEvent.change(await field(), { target: { value: '200' } })
    fireEvent.blur(await field())
    await waitFor(() =>
      expect(m).toHaveBeenCalledWith('/sync/history/lookback', expect.objectContaining({ method: 'PUT', body: '{"days":200}' })),
    )
  })

  it('quick choices fill the field and save; All uses the earliest date', async () => {
    const m = setup(idle)
    await field()
    fireEvent.click(screen.getByRole('button', { name: '1 year' }))
    await waitFor(() => expect(putCalls(m)).toHaveLength(1))
    expect((await field()).value).toBe('365')
    fireEvent.click(screen.getByRole('button', { name: '2 years' }))
    await waitFor(() => expect((screen.getByLabelText(/Look back/) as HTMLInputElement).value).toBe('730'))
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(m).toHaveBeenCalledWith('/sync/history/lookback', expect.objectContaining({ body: '{"days":83}' })))
  })

  it('All falls back to 3650 with no earliest date', async () => {
    const m = setup({ ...idle, earliest_data_date: null })
    await field()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() => expect(m).toHaveBeenCalledWith('/sync/history/lookback', expect.objectContaining({ body: '{"days":3650}' })))
  })

  it('shows a short message for invalid input and does not save', async () => {
    const m = setup(idle)
    for (const bad of ['0', '3651', '']) {
      const el = await field()
      fireEvent.change(el, { target: { value: bad } })
      fireEvent.blur(el)
      expect(screen.getByText(/Enter a whole number from 1 to 3650/)).toBeInTheDocument()
    }
    expect(putCalls(m)).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Fetch older data' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('is greyed out in demo mode with the tooltip', async () => {
    const m = setup(idle, { demo: true })
    const input = await field()
    await waitFor(() => expect(input).toHaveAttribute('aria-disabled', 'true'))
    expect(input).toHaveAttribute('readonly')
    const tips = screen.getAllByRole('tooltip').filter((t) => t.textContent === 'Not available in demo mode')
    expect(tips).toHaveLength(8) // field, four quick choices, fetch button, the two Takeout pickers
    const fetchBtn = screen.getByRole('button', { name: 'Fetch older data' })
    expect(fetchBtn).toHaveAttribute('aria-disabled', 'true')
    expect(fetchBtn).toHaveAccessibleDescription('Not available in demo mode')
    fireEvent.click(fetchBtn)
    fireEvent.click(screen.getByRole('button', { name: '1 year' }))
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.blur(input)
    expect(m.mock.calls.filter((c) => c[1]?.method)).toHaveLength(0)
  })

  it('starts a fetch with a POST and reports a refusal', async () => {
    const m = setup(idle, { post: { ok: false, status: 409, body: { detail: 'Not connected to Google.' } } })
    await field()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Fetch older data' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Fetch older data' }))
    await waitFor(() => expect(m).toHaveBeenCalledWith('/sync/history/fetch', { method: 'POST' }))
    expect(await screen.findByText('Not connected to Google.')).toBeInTheDocument()
  })

  it('shows progress and a Stop button while running', async () => {
    const m = setup({
      ...idle,
      running: true,
      status: 'running',
      progress: { done_types: 3, total_types: 8, fraction: 0.375 },
    })
    const bar = await screen.findByRole('progressbar')
    expect(bar).toHaveAttribute('aria-valuenow', '38')
    expect(screen.getByText(/3 of 8 data types/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fetching…' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(m).toHaveBeenCalledWith('/sync/history/stop', { method: 'POST' }))
  })

  it('shows where the data goes back to and the last target, but not old "added" lines', async () => {
    setup({
      ...idle,
      status: 'done',
      data_from: { minute: '2026-09-19', daily: '2026-07-30' },
      last_fetch: { target: '2026-09-11', finished_at: '2026-12-10T02:30:00+07:00', outcome: 'done' },
      last_result: { from: '2026-09-19', to: '2026-09-19', lines: ['1 day of heart rate'] },
    })
    expect(await screen.findByText(/Oldest minute detail/)).toHaveTextContent('Sep 19, 2026')
    expect(screen.getByText(/Oldest daily data/)).toHaveTextContent('Jul 30, 2026')
    expect(screen.getByText(/Last fetch aimed for Sep 11, 2026/)).toBeInTheDocument()
    expect(screen.queryByText(/Just updated/)).toBeNull()
    expect(screen.queryByText('1 day of heart rate')).toBeNull()
  })

  it('notes the steps and distance re-check for a week after it ran', async () => {
    const finished_at = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    setup({ ...idle, data_from: { minute: '2026-09-19', daily: '2026-09-19' }, steps_repair: { days: 86, finished_at } })
    expect(await screen.findByText(/Steps and distance re-checked for 86 days/)).toBeInTheDocument()
  })

  it('hides the re-check note when it is old, empty or missing', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    expect(recentRepair({ days: 86, finished_at: '2026-12-15T12:00:00Z' }, now)).toBe(true)
    expect(recentRepair({ days: 86, finished_at: '2026-12-12T12:00:00Z' }, now)).toBe(false)
    expect(recentRepair({ days: 0, finished_at: '2026-12-19T12:00:00Z' }, now)).toBe(false)
    expect(recentRepair(null, now)).toBe(false)
    expect(recentRepair(undefined, now)).toBe(false)
  })

  it('shows one line when minute and daily data start the same day', async () => {
    setup({ ...idle, data_from: { minute: '2026-09-19', daily: '2026-09-19' } })
    expect(await screen.findByText(/Your data goes back to/)).toHaveTextContent('Sep 19, 2026')
  })

  it('shows the checking stage before fetching starts', async () => {
    setup({ ...idle, running: true, status: 'running', phase: 'checking', progress: { done_types: 0, total_types: 15, fraction: 0 } })
    expect(await screen.findByText('Checking how far back your data goes…')).toBeInTheDocument()
    expect(screen.queryByText(/data types ·/)).toBeNull()
  })

  it('shows what was added right after a fetch it watched', async () => {
    const live: SyncHistory = { ...idle, running: true, status: 'running' }
    setup(live)
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument()
    Object.assign(live, {
      running: false,
      status: 'done',
      last_result: { from: '2026-09-19', to: '2026-09-19', lines: ['1 day of heart rate'] },
    })
    expect(await screen.findByText(/Just updated Sep 19, 2026/, {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText('1 day of heart rate')).toBeInTheDocument()
  })

  it('offers to resume after a stop or failure', async () => {
    setup({ ...idle, status: 'stopped' })
    expect(await screen.findByRole('button', { name: 'Resume fetching' })).toBeInTheDocument()
    expect(screen.getByText('Stopped', { selector: 'span' })).toBeInTheDocument()
  })

  it('has the Takeout import section, and sends Go to Wipe data from a refusal', async () => {
    const onGoToWipe = vi.fn()
    setup(idle, { onGoToWipe })
    fireEvent.click(await screen.findByRole('button', { name: 'Choose export…' }))
    expect(await screen.findByText(/different Google account/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Go to Wipe data' }))
    expect(onGoToWipe).toHaveBeenCalled()
  })

  it('turns the Takeout import off in demo mode, with the same reason', async () => {
    setup(idle, { demo: true })
    const btn = await screen.findByRole('button', { name: 'Choose export…' })
    await waitFor(() => expect(btn).toHaveAttribute('aria-disabled', 'true'))
  })
})
