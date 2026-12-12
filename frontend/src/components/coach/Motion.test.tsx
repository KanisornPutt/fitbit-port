import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoachSheet } from './CoachPanel'
import { AskAboutThis } from './AskAboutThis'
import { ChatMessages } from './ChatMessages'
import { Composer } from './Composer'
import { jsonResponse, liveSse, mockFetch, renderWithChat } from './testUtils'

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
  const pin = { label: 'Sleep', metric: 'sleep', range: 'week', items: [] } as never

  it('outlines the card itself after layout settles, so it moves with the card', async () => {
    mockReduced(false)
    renderWithChat(
      <section data-testid="card">
        <AskAboutThis pin={pin} />
      </section>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    // Not at once: it waits for the coach panel to open and the layout to move.
    expect(screen.getByTestId('card')).not.toHaveClass('fp-ask-flash')
    await waitFor(() => expect(screen.getByTestId('card')).toHaveClass('fp-ask-flash'))
    // No separate overlay that could be left behind when the layout shifts.
    expect(document.body.querySelectorAll(':scope > .fp-ask-flash')).toHaveLength(0)
  })

  it('does not flash under reduced motion', async () => {
    mockReduced(true)
    renderWithChat(
      <section data-testid="card">
        <AskAboutThis pin={pin} />
      </section>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Ask about this/ }))
    await new Promise((r) => setTimeout(r, 60))
    expect(screen.getByTestId('card')).not.toHaveClass('fp-ask-flash')
  })
})

describe('chat bubbles and streamed text (RM-05)', () => {
  function Chat() {
    return (
      <>
        <ChatMessages />
        <Composer />
      </>
    )
  }

  async function startChat() {
    const live: { current?: ReturnType<typeof liveSse> } = {}
    mockFetch({
      'POST /api/chat': (_u, init) => {
        live.current = liveSse(init?.signal as AbortSignal)
        return live.current.response
      },
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    const view = renderWithChat(<Chat />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'How did I sleep?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(live.current).toBeDefined())
    return { live: live.current!, view }
  }

  it('new bubbles (yours and the reply) rise in', async () => {
    mockReduced(false)
    const { view } = await startChat()
    const mine = screen.getByText('How did I sleep?').closest('div')!
    expect(mine).toHaveClass('fp-rise-in')
    expect(screen.getByText('Thinking…').closest('[aria-busy="true"]')).toHaveClass('fp-rise-in')
    view.unmount()
  })

  it('keeps each recent piece fading as more tokens arrive', async () => {
    mockReduced(false)
    const { live } = await startChat()
    act(() => live.push('token', { text: 'You slept ' }))
    await screen.findByText('You slept')
    act(() => live.push('token', { text: '7h 41m' }))
    await screen.findByText(/7h 41m$/)
    act(() => live.push('token', { text: ' last night.' }))
    const p = (await screen.findByText(/last night\./)).closest('p')!
    const pieces = [...p.querySelectorAll('span.fp-fade-fast')].map((e) => e.textContent)
    // All three pieces are still in their own fading spans; none was cut short.
    expect(pieces).toEqual(['You slept', ' 7h 41m', ' last night.'])
  })

  it('shows streamed text without fades under reduced motion', async () => {
    mockReduced(true)
    const { live } = await startChat()
    act(() => live.push('token', { text: 'Plain answer.' }))
    const p = (await screen.findByText('Plain answer.')).closest('p')!
    expect(p.querySelector('.fp-fade-fast')).toBeNull()
  })
})
