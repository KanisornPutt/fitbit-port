import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SyncStatus } from '../../lib/api'
import { ThemeProvider } from '../../lib/theme'
import { Settings } from '../../pages/Settings'
import { connectionState, dataTypeLabel, errorSummary, relativeTime, tokenRejected } from './settingsLogic'

const TOKEN_ERR = "Client error '400 Bad Request' for url 'https://oauth2.googleapis.com/token'"

function mockApi(auth: unknown, sync: unknown) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === '/auth/status') return { ok: true, json: async () => auth }
    if (url === '/sync/status') return { ok: true, json: async () => sync }
    if (url === '/sync/now') return { ok: true, json: async () => ({ status: 'ok', results: [] }) }
    return { ok: false, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <Settings />
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

const idleSync = (last_result: SyncStatus['last_result'] = null): SyncStatus => ({
  syncing: false,
  last_started_at: '2026-11-30T06:55:34+00:00',
  last_finished_at: '2026-11-30T06:55:37+00:00',
  last_result,
  last_error: null,
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('Settings page', () => {
  it('makes an expired sign-in prominent with a Reconnect action', async () => {
    mockApi(
      { connected: true, expired: true, age_days: 7.8, reconnect_recommended: true },
      idleSync([
        { data_type: 'steps', status: 'error', error: TOKEN_ERR },
        { data_type: 'heart-rate', status: 'error', error: TOKEN_ERR },
      ]),
    )
    renderSettings()
    expect(await screen.findByText('Reconnect needed')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /syncing has paused/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /reconnect google health/i })).toHaveAttribute('href', '/auth/login')
    expect(await screen.findByText(/all 2 types failed/i)).toBeInTheDocument()
    expect(screen.getAllByText(/google rejected the sign-in/i).length).toBeGreaterThan(0)
  })

  it('shows a healthy connection, per-type results and the theme switch', async () => {
    mockApi(
      { connected: true, expired: false, age_days: 2.4, reconnect_recommended: false },
      idleSync([
        { data_type: 'steps', status: 'ok', count: 1200 },
        { data_type: 'sleep', status: 'ok', count: 0 },
      ]),
    )
    renderSettings()
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(await screen.findByText('Up to date')).toBeInTheDocument()
    expect(screen.getByText('1,200 new')).toBeInTheDocument()
    expect(screen.getByText('No new data')).toBeInTheDocument()
    expect(screen.getByRole('radiogroup')).toBeInTheDocument()
  })

  it('after a successful reconnect, confirms it, clears the URL and starts a sync', async () => {
    window.history.replaceState(null, '', '/settings?connected=1')
    const fetchMock = mockApi({ connected: true, age_days: 0, reconnect_recommended: false }, idleSync())
    renderSettings()
    expect(await screen.findByRole('status')).toHaveTextContent(/reconnected to google health/i)
    expect(window.location.search).toBe('')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/sync/now', { method: 'POST' }))
  })

  it('explains a reconnect that failed because the account is not linked', async () => {
    window.history.replaceState(null, '', '/settings?auth_error=account_not_linked')
    mockApi({ connected: false }, idleSync())
    renderSettings()
    expect(await screen.findByRole('status')).toHaveTextContent(/isn't linked in the google health app/i)
  })

  it('triggers a sync from "Sync now"', async () => {
    const fetchMock = mockApi({ connected: false }, idleSync())
    renderSettings()
    expect(await screen.findByRole('link', { name: /connect google health/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /sync now/i }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/sync/now', { method: 'POST' }))
  })
})

describe('settingsLogic', () => {
  it('derives the real connection state', () => {
    expect(connectionState({ connected: false }).kind).toBe('disconnected')
    expect(connectionState({ connected: true, age_days: 3, reconnect_recommended: false })).toMatchObject({ kind: 'ok', daysLeft: 4 })
    expect(connectionState({ connected: true, age_days: 6.5, reconnect_recommended: true })).toMatchObject({ kind: 'expiring', hoursLeft: 12 })
    expect(connectionState({ connected: true, age_days: 7.2, reconnect_recommended: true }).kind).toBe('expired')
    // The 1-hour access token being "expired" alone is normal (it refreshes).
    expect(connectionState({ connected: true, expired: true, age_days: 1, reconnect_recommended: false }).kind).toBe('ok')
  })

  it('treats a sync where every type failed on the token endpoint as rejected', () => {
    const sync = idleSync([{ data_type: 'steps', status: 'error', error: TOKEN_ERR }])
    expect(tokenRejected(sync)).toBe(true)
    expect(connectionState({ connected: true, age_days: 2, reconnect_recommended: false }, sync).kind).toBe('expired')
    expect(tokenRejected(idleSync([{ data_type: 'steps', status: 'error', error: 'timeout' }]))).toBe(false)
  })

  it('ignores token failures from a sync that started before the current sign-in', () => {
    const oldFailedSync = idleSync([{ data_type: 'steps', status: 'error', error: TOKEN_ERR }])
    const freshSignIn = { connected: true, age_days: 0, reconnect_recommended: false, obtained_at: '2026-11-30T07:30:00+00:00' }
    expect(tokenRejected(oldFailedSync, freshSignIn.obtained_at)).toBe(false)
    expect(connectionState(freshSignIn, oldFailedSync).kind).toBe('ok')
  })

  it('formats labels, errors and times', () => {
    expect(dataTypeLabel('active-zone-minutes')).toBe('Active zone minutes')
    expect(errorSummary(TOKEN_ERR)).toBe('Google rejected the sign-in')
    const now = Date.parse('2026-11-30T07:00:00Z')
    expect(relativeTime('2026-11-30T06:55:00Z', now)).toBe('5 min ago')
    expect(relativeTime('2026-11-28T07:00:00Z', now)).toBe('2 days ago')
  })
})
