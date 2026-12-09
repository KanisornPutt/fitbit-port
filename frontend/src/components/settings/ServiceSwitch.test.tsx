import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServiceSwitch } from './ServiceSwitch'
import type { ServiceStatus } from './serviceApi'

function mock(get: ServiceStatus | 404, put?: ServiceStatus | 'error') {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      if (put === 'error') return { ok: false, status: 500, json: async () => ({ detail: 'systemd refused to enable the service.' }) }
      return { ok: true, status: 200, json: async () => put }
    }
    if (get === 404) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => get }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderSwitch(onStopping = vi.fn(), stopping = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ServiceSwitch stopping={stopping} onStopping={onStopping} />
    </QueryClientProvider>,
  )
  return onStopping
}

const st = (state: ServiceStatus['state'], served = false): ServiceStatus => ({ state, running: state === 'on', served_by_service: served })

afterEach(() => vi.unstubAllGlobals())

describe('ServiceSwitch', () => {
  it('states each state in plain words', async () => {
    mock(st('on'))
    renderSwitch()
    expect(await screen.findByText('On: syncs every 30 minutes, starts at login')).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Keep syncing when the dashboard is closed' }).getAttribute('aria-checked')).toBe('true')
  })

  it.each([
    ['off', 'Off'],
    ['not_installed', 'Not installed'],
    ['unavailable', 'Not available on this system'],
  ] as const)('%s', async (state, text) => {
    mock(st(state))
    renderSwitch()
    expect(await screen.findByText(text)).toBeTruthy()
    const sw = screen.getByRole('switch')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    if (state === 'unavailable') {
      expect(sw.getAttribute('aria-disabled')).toBe('true')
      expect(sw).toHaveAccessibleDescription(/isn't available on this system/)
    } else {
      expect(sw.getAttribute('aria-disabled')).toBeNull()
    }
  })

  it('is hidden in demo mode', async () => {
    const fetchMock = mock(404)
    renderSwitch()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('turns on with PUT {enabled:true}', async () => {
    const fetchMock = mock(st('not_installed'), st('on'))
    renderSwitch()
    fireEvent.click(await screen.findByRole('switch'))
    expect(await screen.findByText('On: syncs every 30 minutes, starts at login')).toBeTruthy()
    const put = fetchMock.mock.calls.find((c) => c[1]?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ enabled: true })
  })

  it('turning off the serving service reports the stop', async () => {
    mock(st('on', true), { ...st('off', true), stopping: true })
    const onStopping = renderSwitch()
    fireEvent.click(await screen.findByRole('switch'))
    await waitFor(() => expect(onStopping).toHaveBeenCalled())
  })

  it('says the backend is stopping and offers make dev', async () => {
    mock(st('off', true))
    renderSwitch(vi.fn(), true)
    expect(await screen.findByText('The backend is stopping. Start it again with make dev.')).toBeTruthy()
    const sw = screen.getByRole('switch')
    expect(sw.getAttribute('aria-disabled')).toBe('true')
    expect(sw).toHaveAccessibleDescription(/The backend is stopping, so this can no longer be changed\./)
  })

  it('shows the failure in words', async () => {
    mock(st('off'), 'error')
    renderSwitch()
    fireEvent.click(await screen.findByRole('switch'))
    expect(await screen.findByText('systemd refused to enable the service.')).toBeTruthy()
  })
})
