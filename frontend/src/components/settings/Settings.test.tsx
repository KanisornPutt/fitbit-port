import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SyncStatus } from '../../lib/api'
import { ThemeProvider } from '../../lib/theme'
import { Settings } from '../../pages/Settings'
import {
  connectionState,
  dataTypeLabel,
  errorSummary,
  expiryCountdown,
  notifyExpiryIfDue,
  relativeTime,
  resetExpiryNotifyMemory,
  setExpiryNotify,
  syncIsStale,
  tokenRejected,
} from './settingsLogic'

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
  vi.restoreAllMocks()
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

  it('explains a refused different account and the button scrolls to the highlighted Wipe card', async () => {
    window.history.replaceState(null, '', '/settings?auth_error=different_account')
    mockApi({ connected: true, age_days: 1, reconnect_recommended: false, account_known: true }, idleSync())
    const scrollIntoView = vi.fn()
    Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true })
    renderSettings()
    expect(await screen.findByRole('status')).toHaveTextContent(/different Google account from the one this data belongs to/i)
    fireEvent.click(screen.getByRole('button', { name: 'Go to Wipe data' }))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById('sec-wipe'))
    expect(document.getElementById('sec-wipe')).toHaveClass('ring-2')
    delete (window.HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('triggers a sync from "Sync now"', async () => {
    const fetchMock = mockApi({ connected: false }, idleSync())
    renderSettings()
    expect(await screen.findByRole('link', { name: /connect google health/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /sync now/i }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/sync/now', { method: 'POST' }))
  })
})

describe('Settings layout (UX-01)', () => {
  const ORDER = ['sec-health', 'sec-connection', 'sec-appearance', 'sec-coach', 'sec-sync', 'sec-history', 'sec-backups', 'sec-logs', 'sec-wipe']

  it('shows the cards in one column, in the phone order, with no two-column grid', async () => {
    mockApi({ connected: true, expired: false, age_days: 2.4, reconnect_recommended: false }, idleSync())
    const { container } = renderSettings()
    await screen.findByText('Connected')
    const wrap = container.querySelector('#settings-cards') as HTMLElement
    const ids = [...wrap.children].map((el) => el.id)
    expect(ids).toEqual(ORDER)
    expect(wrap.className).not.toMatch(/grid-cols/)
    expect(container.innerHTML).not.toMatch(/@\[704px\]:grid-cols-2/)
    // Every card is a container so its two zones can follow the card's own width.
    for (const el of wrap.children) expect(el.className).toContain('@container')
  })

  it('has a section list whose links point at the cards, in order', async () => {
    mockApi({ connected: true, expired: false, age_days: 2.4, reconnect_recommended: false }, idleSync())
    renderSettings()
    await screen.findByText('Connected')
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual(['Health profile', 'Connection', 'Appearance', 'Coach', 'Sync', 'History', 'Backups', 'Logs', 'Wipe data'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual(ORDER.map((id) => `#${id}`))
    for (const a of links) expect(document.getElementById(a.getAttribute('href')!.slice(1))).not.toBeNull()
    expect(links[0]).toHaveAttribute('aria-current', 'true')
  })

  it('jumps to a card on click and highlights the card in view', async () => {
    // A page taller than the window, scrolled part way (jsdom's scrollHeight is 0, which reads as the bottom,
    // and its scrollY is 0, which reads as the top).
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000)
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(800)
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    let callback: IntersectionObserverCallback = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    )
    mockApi({ connected: true, expired: false, age_days: 2.4, reconnect_recommended: false }, idleSync())
    renderSettings()
    await screen.findByText('Connected')
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    fireEvent.click(within(nav).getByRole('link', { name: 'Sync' }))
    expect(scrollIntoView).toHaveBeenCalled()
    expect(within(nav).getByRole('link', { name: 'Sync' })).toHaveAttribute('aria-current', 'true')
    const passing = (id: string) =>
      act(() => callback([{ isIntersecting: true, target: document.getElementById(id)! } as unknown as IntersectionObserverEntry], {} as IntersectionObserver))
    // Cards the click's smooth scroll passes don't take the highlight...
    passing('sec-history')
    expect(within(nav).getByRole('link', { name: 'Sync' })).toHaveAttribute('aria-current', 'true')
    // ...until the scroll ends; then the card in view does.
    act(() => void window.dispatchEvent(new Event('scrollend')))
    passing('sec-history')
    expect(within(nav).getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'true')
    expect(within(nav).getByRole('link', { name: 'Sync' })).not.toHaveAttribute('aria-current')
  })

  it('keeps Wipe data highlighted after its click, though the page bottoms out with Backups at the top', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    let callback: IntersectionObserverCallback = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    )
    mockApi({ connected: true, expired: false, age_days: 2.4, reconnect_recommended: false }, idleSync())
    renderSettings()
    await screen.findByText('Connected')
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    fireEvent.click(within(nav).getByRole('link', { name: 'Wipe data' }))
    for (const id of ['sec-history', 'sec-backups']) {
      act(() => callback([{ isIntersecting: true, target: document.getElementById(id)! } as unknown as IntersectionObserverEntry], {} as IntersectionObserver))
    }
    act(() => void window.dispatchEvent(new Event('scrollend')))
    expect(within(nav).getByRole('link', { name: 'Wipe data' })).toHaveAttribute('aria-current', 'true')
  })

  it('highlights the last card at the bottom of the page and the first at the top', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    mockApi({ connected: true, expired: false, age_days: 2.4, reconnect_recommended: false }, idleSync())
    renderSettings()
    await screen.findByText('Connected')
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    // jsdom: scrollHeight 0 and innerHeight 768, so any scroll away from the top counts as the bottom.
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(400)
    act(() => void window.dispatchEvent(new Event('scroll')))
    expect(within(nav).getByRole('link', { name: 'Wipe data' })).toHaveAttribute('aria-current', 'true')
    // Back at the top, the first card again.
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(0)
    act(() => void window.dispatchEvent(new Event('scroll')))
    expect(within(nav).getByRole('link', { name: 'Health profile' })).toHaveAttribute('aria-current', 'true')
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

describe('expiry countdown (R3-03)', () => {
  const at = (age_days: number) => connectionState({ connected: true, age_days })

  it('is quiet before day 5 and starts exactly at day 5', () => {
    expect(at(4.99).kind).toBe('ok')
    expect(at(5).kind).toBe('expiring')
    expect(at(6.9).kind).toBe('expiring')
    expect(at(7).kind).toBe('expired')
  })

  it('words the remaining time in days, then hours in the last day', () => {
    const text = (age: number) => {
      const s = at(age)
      if (s.kind !== 'expiring') throw new Error('not expiring')
      return expiryCountdown(s)
    }
    expect(text(5)).toBe('Sign-in expires in about 2 days — reconnect any time')
    expect(text(6)).toBe('Sign-in expires in about 1 day — reconnect any time')
    expect(text(6.5)).toBe('Sign-in expires in about 12 hours — reconnect any time')
  })

  it('shows the countdown on the Settings connection card', async () => {
    mockApi({ connected: true, age_days: 5.2 }, idleSync())
    renderSettings()
    expect(await screen.findByText(/Sign-in expires in about 2 days/)).toBeInTheDocument()
  })
})

describe('expiry notification (R3-03)', () => {
  const expiring = connectionState({ connected: true, age_days: 5.5 })

  function stubNotification(permission: NotificationPermission) {
    const ctor = vi.fn()
    const Fake = Object.assign(ctor, { permission, requestPermission: vi.fn(async () => permission) })
    vi.stubGlobal('Notification', Fake)
    return Fake
  }

  afterEach(() => {
    window.localStorage.clear()
    resetExpiryNotifyMemory()
  })

  it('stays off by default and never asks for permission on its own', () => {
    const N = stubNotification('default')
    expect(notifyExpiryIfDue(expiring)).toBe(false)
    expect(N.requestPermission).not.toHaveBeenCalled()
  })

  it('fires once per day when enabled and granted, only inside the window', async () => {
    const N = stubNotification('granted')
    expect(await setExpiryNotify(true)).toBe(true)
    expect(notifyExpiryIfDue(connectionState({ connected: true, age_days: 3 }))).toBe(false)
    expect(notifyExpiryIfDue(expiring, new Date(2026, 11, 5, 9))).toBe(true)
    expect(notifyExpiryIfDue(expiring, new Date(2026, 11, 5, 15))).toBe(false)
    expect(N).toHaveBeenCalledTimes(1)
    resetExpiryNotifyMemory()
    expect(notifyExpiryIfDue(expiring, new Date(2026, 11, 6, 9))).toBe(true)
  })

  it('does not enable when permission is denied', async () => {
    stubNotification('denied')
    expect(await setExpiryNotify(true)).toBe(false)
    expect(notifyExpiryIfDue(expiring)).toBe(false)
  })

  it('survives unavailable localStorage', async () => {
    stubNotification('granted')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(await setExpiryNotify(true)).toBe(true)
    expect(notifyExpiryIfDue(expiring)).toBe(false)
    vi.restoreAllMocks()
  })
})

describe('stale sync highlight (R3-05)', () => {
  it('flags a last sync older than 2 hours', () => {
    const now = Date.parse('2026-11-30T12:00:00Z')
    expect(syncIsStale('2026-11-30T10:30:00Z', now)).toBe(false)
    expect(syncIsStale('2026-11-30T09:59:00Z', now)).toBe(true)
    expect(syncIsStale(null, now)).toBe(false)
  })
})
