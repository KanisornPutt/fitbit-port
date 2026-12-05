import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionStatus, Shell } from './Shell'

function mockApi(auth: object, sync: object) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes('/auth/status') ? auth : sync) }),
    ),
  )
}

function renderStatus() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConnectionStatus />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('app shell', () => {
  it('does not render the theme switch; Settings → Appearance is the only control', async () => {
    mockApi({ connected: true, age_days: 1, reconnect_recommended: false }, { last_result: [] })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/" element={<p>page body</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Fitbit connected')).toBeInTheDocument()
    expect(screen.getByText('page body')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /auto|light|dark/i })).not.toBeInTheDocument()
  })
})

describe('sidebar connection status', () => {
  it('warns that data is not syncing once the sign-in has expired', async () => {
    mockApi({ connected: true, age_days: 7.8, reconnect_recommended: true }, { last_result: [] })
    renderStatus()
    expect(await screen.findByText('Fitbit sign-in expired')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /reconnect in settings/i })).toHaveAttribute('href', '/settings')
    expect(screen.queryByText('Fitbit connected')).not.toBeInTheDocument()
  })

  it('counts down from day 5 and links to Settings', async () => {
    mockApi({ connected: true, age_days: 5.1, reconnect_recommended: false }, { last_result: [] })
    renderStatus()
    expect(await screen.findByText(/Sign-in expires in about 2 days/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /reconnect in settings/i })).toHaveAttribute('href', '/settings')
  })

  it('shows connected without a call to action while the sign-in is fresh', async () => {
    mockApi({ connected: true, age_days: 1, reconnect_recommended: false }, { last_result: [] })
    renderStatus()
    expect(await screen.findByText('Fitbit connected')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
