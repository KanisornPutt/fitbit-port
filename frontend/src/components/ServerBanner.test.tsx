import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportFailure, resetReachability, setRecoverHandler } from '../lib/reachability'
import { ServerBanner } from './ServerBanner'

let healthy = false
const fetchMock = vi.fn(async (url: string) => {
  if (url === '/health') return healthy ? { ok: true, status: 200, json: async () => ({ status: 'ok' }) } : Promise.reject(new TypeError('Failed to fetch'))
  return { ok: false, status: 404, json: async () => ({}) }
})
const probes = () => fetchMock.mock.calls.filter((c) => c[0] === '/health').length

beforeEach(() => {
  healthy = false
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setRecoverHandler(null)
  resetReachability()
})

describe('ServerBanner', () => {
  it('shows after a network failure when the health probe also fails, as a polite status', async () => {
    render(<ServerBanner />)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => reportFailure(new TypeError('Failed to fetch')))
    const banner = await screen.findByRole('status')
    expect(banner).toHaveTextContent("Can't reach FitBit Port. Retrying…")
    expect(banner).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByRole('button', { name: 'Retry' }).className).toContain('min-h-11')
  })

  it('treats a 5xx as unreachable but never a 4xx', async () => {
    render(<ServerBanner />)
    act(() => reportFailure(Object.assign(new Error('nope'), { status: 404 })))
    act(() => reportFailure(Object.assign(new Error('bad'), { status: 422 })))
    await new Promise((r) => setTimeout(r, 10))
    expect(probes()).toBe(0)
    expect(screen.queryByRole('status')).toBeNull()
    act(() => reportFailure(Object.assign(new Error('proxy'), { status: 502 })))
    expect(await screen.findByRole('status')).toBeInTheDocument()
  })

  it('stays hidden when one request failed but the server is fine', async () => {
    healthy = true
    render(<ServerBanner />)
    act(() => reportFailure(new TypeError('Failed to fetch')))
    await waitFor(() => expect(probes()).toBe(1))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('Retry probes now and the banner clears on success, refetching the app', async () => {
    const recovered = vi.fn()
    setRecoverHandler(recovered)
    render(<ServerBanner />)
    act(() => reportFailure(new TypeError('x')))
    await screen.findByRole('status')
    const before = probes()
    healthy = true
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(probes()).toBe(before + 1)
    expect(recovered).toHaveBeenCalledTimes(1)
  })

  it('re-probes on a backoff while shown (3s, then 6s)', async () => {
    vi.useFakeTimers()
    render(<ServerBanner />)
    await act(async () => reportFailure(new TypeError('x')))
    expect(probes()).toBe(1)
    await act(async () => vi.advanceTimersByTimeAsync(2999))
    expect(probes()).toBe(1)
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(probes()).toBe(2)
    await act(async () => vi.advanceTimersByTimeAsync(5999))
    expect(probes()).toBe(2)
    await act(async () => vi.advanceTimersByTimeAsync(1))
    expect(probes()).toBe(3)
  })

  it('counts a health answer that is not status ok as down', async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ status: 'starting' }) }))
    render(<ServerBanner />)
    act(() => reportFailure(new TypeError('x')))
    expect(await screen.findByRole('status')).toBeInTheDocument()
  })
})

describe('query cache hook', () => {
  it('a failed query in the shared client reaches the banner', async () => {
    const { queryClient } = await import('../lib/queryClient')
    queryClient.clear()
    render(
      <QueryClientProvider client={queryClient}>
        <ServerBanner />
      </QueryClientProvider>,
    )
    await expect(
      queryClient.fetchQuery({ queryKey: ['t'], queryFn: () => Promise.reject(new TypeError('Failed to fetch')), retry: false }),
    ).rejects.toThrow()
    expect(await screen.findByRole('status')).toBeInTheDocument()
    void QueryClient
  })
})
