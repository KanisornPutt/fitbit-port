import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '../../lib/theme'
import MotionPreview from './MotionPreview'

function Where() {
  return <div data-testid="path">{useLocation().pathname}</div>
}

async function renderRoutesAt(path: string) {
  const { AppRoutes } = await import('../../routes')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
          <Where />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

function renderPage() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <MotionPreview />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.resetModules()
})

describe('/dev/motion route (RB-03)', () => {
  it('opens the preview in a dev build', async () => {
    await renderRoutesAt('/dev/motion')
    expect(await screen.findByText('Motion preview')).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/dev/motion')
  })

  it('is absent when DEV is false (redirects to Today)', async () => {
    vi.stubEnv('DEV', false)
    vi.resetModules()
    await renderRoutesAt('/dev/motion')
    expect(screen.getByTestId('path')).toHaveTextContent('/today')
    expect(screen.queryByText('Motion preview')).not.toBeInTheDocument()
  })
})

describe('MotionPreview page', () => {
  it('has all four sections', () => {
    renderPage()
    for (const title of ['Saved toast', 'Undo bar', 'Settings dialogs', 'Confirmation cards']) {
      expect(screen.getByText(title)).toBeInTheDocument()
    }
  })

  it('shows the toast, opens a dialog and adds a confirmation card without calling the API', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Show toast' }))
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(/Saved to your journal/)

    fireEvent.click(screen.getByRole('button', { name: 'Wipe all data' }))
    expect(screen.getByRole('dialog', { name: 'Wipe all data?' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add card' }))
    expect(screen.getByRole('group', { name: 'Confirm this change' })).toBeInTheDocument()
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: "Don't save" }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(screen.getByText("Not saved. I won't change anything.")).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('answers a try and undoes it, without calling the API', async () => {
    renderPage()
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: /^Done:/ }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(screen.getByText('Marked done.')).toBeInTheDocument()
    // RM-06: the bar runs along the bottom of the try row, so the row must be its containing block.
    expect(screen.getByTestId('undo-bar').closest('li')).toHaveClass('relative')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(screen.getByRole('button', { name: /^Done:/ })).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})
