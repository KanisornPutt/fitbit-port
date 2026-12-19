import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '../Shell'
import { AskAboutThis } from './AskAboutThis'
import { DockedPanel } from './CoachPanel'
import { Composer } from './Composer'
import { jsonResponse, makeClient, mockFetch, renderWithChat } from './testUtils'

function setWidth(w: number) {
  window.innerWidth = w
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

beforeEach(() => {
  mockFetch({ 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }), 'GET /auth/status': () => jsonResponse({ connected: true, age_days: 1 }), 'GET /api/sync': () => jsonResponse({ last_result: [] }) })
  window.innerWidth = 1280
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.innerWidth = 1024
})

const stored = () => JSON.parse(localStorage.getItem('fp.coach.panel') ?? '{}')

describe('docked panel resize', () => {
  it('is a separator with value, min and max; max = half the window or window - sidebar - 480', () => {
    renderWithChat(<DockedPanel />)
    const sep = screen.getByRole('separator', { name: 'Resize coach panel' })
    expect(sep).toHaveAttribute('aria-valuenow', '380')
    expect(sep).toHaveAttribute('aria-valuemin', '320')
    expect(sep).toHaveAttribute('aria-valuemax', '568') // 1280 - 232 - 480
    expect(sep).toHaveAttribute('aria-orientation', 'vertical')
    expect(screen.getByRole('complementary', { name: 'Coach' })).toHaveStyle({ width: '380px' })
  })

  it('the maximum is half the window on a wide screen', () => {
    window.innerWidth = 1920
    renderWithChat(<DockedPanel />)
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuemax', '960')
  })

  it('arrow keys, Shift+arrows, Home and End resize within the bounds and remember the width', () => {
    renderWithChat(<DockedPanel />)
    const sep = screen.getByRole('separator')
    fireEvent.keyDown(sep, { key: 'ArrowLeft' })
    expect(sep).toHaveAttribute('aria-valuenow', '396')
    fireEvent.keyDown(sep, { key: 'ArrowLeft', shiftKey: true })
    expect(sep).toHaveAttribute('aria-valuenow', '460')
    fireEvent.keyDown(sep, { key: 'ArrowRight' })
    expect(sep).toHaveAttribute('aria-valuenow', '444')
    fireEvent.keyDown(sep, { key: 'End' })
    expect(sep).toHaveAttribute('aria-valuenow', '568')
    fireEvent.keyDown(sep, { key: 'ArrowLeft', shiftKey: true })
    expect(sep).toHaveAttribute('aria-valuenow', '568') // never past the maximum
    fireEvent.keyDown(sep, { key: 'Home' })
    expect(sep).toHaveAttribute('aria-valuenow', '320')
    fireEvent.keyDown(sep, { key: 'ArrowRight', shiftKey: true })
    expect(sep).toHaveAttribute('aria-valuenow', '320') // never under the minimum
    expect(stored().width).toBe(320)
  })

  it('dragging the left edge sets the width from the pointer, clamped to the bounds', () => {
    renderWithChat(<DockedPanel />)
    const sep = screen.getByRole('separator')
    fireEvent.pointerDown(sep)
    fireEvent(window, new MouseEvent('pointermove', { clientX: 800 }))
    expect(sep).toHaveAttribute('aria-valuenow', '480') // 1280 - 800
    fireEvent(window, new MouseEvent('pointermove', { clientX: 100 }))
    expect(sep).toHaveAttribute('aria-valuenow', '568')
    fireEvent(window, new MouseEvent('pointermove', { clientX: 1250 }))
    expect(sep).toHaveAttribute('aria-valuenow', '320')
    fireEvent(window, new MouseEvent('pointerup'))
    fireEvent(window, new MouseEvent('pointermove', { clientX: 700 })) // no longer dragging
    expect(sep).toHaveAttribute('aria-valuenow', '320')
    expect(stored().width).toBe(320)
  })

  it('starts from the remembered width, and clamps it to a smaller window', () => {
    localStorage.setItem('fp.coach.panel', JSON.stringify({ width: 450, collapsed: false }))
    const first = renderWithChat(<DockedPanel />)
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '450')
    first.unmount()
    localStorage.setItem('fp.coach.panel', JSON.stringify({ width: 900, collapsed: false }))
    renderWithChat(<DockedPanel />)
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '568')
  })

  it('works when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    renderWithChat(<DockedPanel />)
    fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' })
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '396')
    vi.restoreAllMocks()
  })

  it('collapses to a rail and the choice is remembered', () => {
    const first = renderWithChat(<DockedPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }))
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    expect(stored().collapsed).toBe(true)
    first.unmount()
    renderWithChat(<DockedPanel />)
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open coach' }))
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
    expect(stored().collapsed).toBe(false)
  })
})

function renderShell(path: string) {
  const client = makeClient()
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/today" element={<AskAboutThis pin={{ label: 'Recovery · 66', values: { recovery_score: 66 } }} />} />
            <Route path="/coach" element={<><p>the coach page</p><Composer /></>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('where the coach appears', () => {
  it('is docked on a page from 1100 px, and hidden on the Coach page', () => {
    setWidth(1280)
    const first = renderShell('/today')
    expect(screen.getByRole('complementary', { name: 'Coach' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask coach' })).not.toBeInTheDocument()
    first.unmount()
    renderShell('/coach')
    expect(screen.getByText('the coach page')).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Coach' })).not.toBeInTheDocument()
  })

  it('"Open full page" goes to /coach and the docked panel steps aside', () => {
    setWidth(1280)
    renderShell('/today')
    fireEvent.click(screen.getByRole('button', { name: 'Open full page' }))
    expect(screen.getByText('the coach page')).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Coach' })).not.toBeInTheDocument()
  })

  it('between 768 and 1099 px it is a sheet opened from a button; Escape closes it and focus returns', async () => {
    setWidth(900)
    renderShell('/today')
    expect(screen.queryByRole('complementary', { name: 'Coach' })).not.toBeInTheDocument()
    const fab = screen.getByRole('button', { name: 'Ask coach' })
    fab.focus()
    fireEvent.click(fab)
    const sheet = screen.getByRole('dialog', { name: 'Coach' })
    expect(sheet).toHaveAttribute('aria-modal', 'true')
    await waitFor(() => expect(within(sheet).getByRole('textbox', { name: 'Message' })).toHaveFocus())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Coach' })).not.toBeInTheDocument()
  })

  it('"Ask about this" on a phone goes to the Coach page with the pin attached, no sheet', () => {
    setWidth(600)
    renderShell('/today')
    expect(screen.queryByRole('button', { name: 'Ask coach' })).not.toBeInTheDocument() // the Coach tab is the entry on phones
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' }))
    expect(screen.getByText('the coach page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Coach' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Attached to your next message' })).toHaveTextContent('Recovery · 66')
  })

  it('"Ask about this" from 768 to 1099 px opens the sheet with the pin attached', () => {
    setWidth(900)
    renderShell('/today')
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' }))
    const sheet = screen.getByRole('dialog', { name: 'Coach' })
    expect(within(sheet).getByRole('group', { name: 'Attached to your next message' })).toHaveTextContent('Recovery · 66')
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Close coach' }).pop()!)
    expect(screen.queryByRole('dialog', { name: 'Coach' })).not.toBeInTheDocument()
  })

  it('"Ask about this" on a wide screen expands a collapsed panel', () => {
    setWidth(1280)
    localStorage.setItem('fp.coach.panel', JSON.stringify({ width: 380, collapsed: true }))
    renderShell('/today')
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' }))
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Attached to your next message' })).toBeInTheDocument()
  })

  it('the phone tab bar is Today, Journal, Coach, Sleep and More', () => {
    setWidth(400)
    renderShell('/today')
    const tabbar = screen.getAllByRole('navigation', { name: 'Main' }).find((n) => n.classList.contains('fixed'))!
    expect(within(tabbar).getAllByRole('link').map((a) => a.textContent)).toEqual(['Today', 'Journal', 'Coach', 'Sleep'])
    expect(within(tabbar).getByRole('button', { name: /more/i })).toBeInTheDocument()
    expect(within(tabbar).getByRole('link', { name: 'Coach' })).toHaveAttribute('href', '/coach')
  })
})
