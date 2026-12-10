import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoachSheet } from './CoachPanel'
import { AskAboutThis } from './AskAboutThis'
import { jsonResponse, mockFetch, renderWithChat } from './testUtils'

function mockReduced(reduced: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  )
}

beforeEach(() => {
  mockFetch({ 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
  window.innerWidth = 900
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.innerWidth = 1024
  document.querySelectorAll('.fp-ask-flash').forEach((e) => e.remove())
})

function Harness() {
  return (
    <>
      <AskAboutThis pin={{ label: 'Sleep', metric: 'sleep', range: 'week', items: [] } as never} />
      <CoachSheet />
    </>
  )
}

describe('coach sheet exit (RM-04)', () => {
  const animate = vi.fn(() => ({ cancel: () => {} }))
  beforeEach(() => {
    animate.mockClear()
    Element.prototype.animate = animate as never
  })
  afterEach(() => {
    delete (Element.prototype as { animate?: unknown }).animate
  })

  it('stays mounted for the exit, then unmounts', async () => {
    mockReduced(false)
    renderWithChat(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(dialog).toBeInTheDocument() // still there, animating out
    expect(animate).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('unmounts at once under reduced motion', async () => {
    mockReduced(true)
    renderWithChat(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(animate).not.toHaveBeenCalled()
  })
})

describe('Ask about this outline (RM-07f)', () => {
  it('shows an overlay, but not under reduced motion', () => {
    mockReduced(false)
    const { unmount } = renderWithChat(
      <section>
        <AskAboutThis pin={{ label: 'Sleep', metric: 'sleep', range: 'week', items: [] } as never} />
      </section>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    expect(document.querySelector('.fp-ask-flash')).toBeInTheDocument()
    document.querySelector('.fp-ask-flash')?.remove()
    unmount()
    mockReduced(true)
    renderWithChat(
      <section>
        <AskAboutThis pin={{ label: 'Sleep', metric: 'sleep', range: 'week', items: [] } as never} />
      </section>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    expect(document.querySelector('.fp-ask-flash')).not.toBeInTheDocument()
  })
})
