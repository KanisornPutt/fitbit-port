import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectionStatus } from './Shell'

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

describe('sidebar connection status', () => {
  it('warns that data is not syncing once the sign-in has expired', async () => {
    mockApi({ connected: true, age_days: 7.8, reconnect_recommended: true }, { last_result: [] })
    renderStatus()
    expect(await screen.findByText('Fitbit sign-in expired')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /reconnect in settings/i })).toHaveAttribute('href', '/settings')
    expect(screen.queryByText('Fitbit connected')).not.toBeInTheDocument()
  })

  it('shows connected without a call to action while the sign-in is fresh', async () => {
    mockApi({ connected: true, age_days: 1, reconnect_recommended: false }, { last_result: [] })
    renderStatus()
    expect(await screen.findByText('Fitbit connected')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
