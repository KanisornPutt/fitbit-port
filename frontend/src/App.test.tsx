import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ThemeProvider } from './lib/theme'
import { AppRoutes } from './routes'

function Where() {
  const location = useLocation()
  return <div data-testid="path">{location.pathname}</div>
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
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

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})

describe('routing', () => {
  it('renders the Today page at / (redirect to /today)', () => {
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>,
    )
    expect(window.location.pathname).toBe('/today')
    // Release 0.10: Today waits for its story data, then lands at once (no layout shift).
    expect(screen.getByText(/loading today's notes/i)).toBeInTheDocument()
  })

  it.each([
    ['/today', 'Field notes · Today'],
    ['/journal', 'Field notes · Journal'],
    ['/sleep', 'Field notes · Sleep'],
    ['/vitals', 'Field notes · Vitals'],
    ['/activity', 'Field notes · Activity'],
    ['/insights', 'Field notes · Insights'],
    ['/goals', 'Field notes · Goals'],
    ['/settings', 'Field notes · Settings'],
  ])('deep link %s opens that page', (path, kicker) => {
    renderAt(path)
    expect(screen.getByText(kicker)).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent(path)
  })

  it('opens the Coach page at /coach, with a sidebar item', () => {
    renderAt('/coach')
    expect(screen.getByRole('heading', { level: 1, name: 'Coach' })).toBeInTheDocument()
    expect(screen.getByTestId('path')).toHaveTextContent('/coach')
    const sidebar = screen.getByRole('complementary', { name: 'Main' })
    expect(sidebar.querySelector('[aria-current="page"]')).toHaveTextContent('Coach')
    expect(document.title).toBe('Coach · FitBit Port')
  })

  it('redirects unknown paths to /today', () => {
    renderAt('/nope')
    expect(screen.getByTestId('path')).toHaveTextContent('/today')
  })

  it('marks the current page in the sidebar and sets the document title', () => {
    renderAt('/sleep')
    const sidebar = screen.getByRole('complementary', { name: 'Main' })
    const current = sidebar.querySelector('[aria-current="page"]')
    expect(current).toHaveTextContent('Sleep')
    expect(document.title).toBe('Sleep · FitBit Port')
  })

  it('navigates by URL when a nav link is clicked', () => {
    renderAt('/today')
    const sidebar = screen.getByRole('complementary', { name: 'Main' })
    const link = Array.from(sidebar.querySelectorAll('a')).find((a) => a.textContent === 'Goals')!
    act(() => link.click())
    expect(screen.getByTestId('path')).toHaveTextContent('/goals')
    expect(screen.getByText('Field notes · Goals')).toBeInTheDocument()
  })

  it('phone tab bar shows Today, Journal, Coach, Sleep plus More, which lists the other pages', () => {
    renderAt('/vitals')
    const tabbar = screen.getAllByRole('navigation', { name: 'Main' }).find((n) => n.tagName === 'NAV' && n.classList.contains('fixed'))!
    expect(Array.from(tabbar.querySelectorAll('a')).map((a) => a.textContent)).toEqual(['Today', 'Journal', 'Coach', 'Sleep'])
    const more = screen.getByRole('button', { name: /more/i })
    expect(more).toHaveAttribute('aria-current', 'page')
    act(() => more.click())
    const sheet = screen.getByRole('dialog', { name: 'More pages' })
    expect(Array.from(sheet.querySelectorAll('a')).map((a) => a.textContent)).toEqual(['Vitals', 'Activity', 'Insights', 'Goals', 'Settings'])
  })
})
