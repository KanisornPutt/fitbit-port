import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AskAboutThis } from './AskAboutThis'
import { ChatMessages } from './ChatMessages'
import { Composer } from './Composer'
import { HistoryList } from './HistoryList'
import { chatBody, jsonResponse, liveSse, mockFetch, NewChatButton, OpenChatButton, renderWithChat, sseResponse } from './testUtils'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function Chat() {
  return (
    <>
      <AskAboutThis pin={{ label: 'Recovery · 66', metric: 'recovery', range: 'latest night', values: { recovery_score: 66 } }} />
      <ChatMessages />
      <Composer />
    </>
  )
}

async function ask(text: string) {
  const box = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(box, { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

const reply = (extra: [string, unknown][] = []) =>
  sseResponse([
    ['tool', { tool: 'get_day', summary: 'today · sleep, last 7 nights' }],
    ['token', { text: "It's mostly sleep.\n\n- Recovery: 66\n" }],
    ['token', { text: '- HRV: 113 ms' }],
    ...extra,
    ['done', { conversation_id: 'c1', cap_reached: false, num_turns: 2, tool_count: 1 }],
  ])

describe('streaming', () => {
  it('shows a trailing "Sources:" list as a quiet footnote under the answer', async () => {
    mockFetch({
      'POST /api/chat': () =>
        sseResponse([
          ['token', { text: 'Yes, a small arm session is fine.\n\nSources:\n- Run yesterday: 57 min, avg HR 157 bpm' }],
          ['done', { conversation_id: 'c1' }],
        ]),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('Is lifting fine today?')
    expect(await screen.findByText('Yes, a small arm session is fine.')).toBeInTheDocument()
    expect(screen.getByText('Sources')).toBeInTheDocument()
    expect(screen.queryByText('Sources:')).not.toBeInTheDocument()
    expect(within(screen.getByRole('list')).getByRole('listitem')).toHaveTextContent('Run yesterday: 57 min, avg HR 157 bpm')
  })

  it('renders the answer, the "Looked up" line and bullets as a list, then follows up in the same conversation', async () => {
    const fetchMock = mockFetch({ 'POST /api/chat': () => reply(), 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
    renderWithChat(<Chat />)
    expect(screen.getByRole('button', { name: 'Opus' })).toHaveAttribute('aria-pressed', 'true')

    await ask('Why is my recovery low?')
    expect(await screen.findByText("It's mostly sleep.")).toBeInTheDocument()
    expect(screen.getByText(/Looked up: today · sleep, last 7 nights/)).toBeInTheDocument()
    const items = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual(['Recovery: 66', 'HRV: 113 ms'])
    expect(screen.getByText('Why is my recovery low?')).toBeInTheDocument()
    expect(chatBody(fetchMock)).toEqual({ message: 'Why is my recovery low?', model: 'opus' })

    await waitFor(() => {
      const send = screen.getByRole('button', { name: 'Send' }) // empty box again
      expect(send).toHaveAttribute('aria-disabled', 'true')
      expect(send).toHaveAccessibleDescription('Type a message first.')
    })
    await ask('And HRV?')
    await waitFor(() => expect(chatBody(fetchMock, 1)).toMatchObject({ message: 'And HRV?', conversation_id: 'c1' }))
  })

  it('announces streamed text politely and marks the answer busy while it streams', async () => {
    const live: { current?: ReturnType<typeof liveSse> } = {}
    mockFetch({
      'POST /api/chat': (_u, init) => {
        live.current = liveSse(init?.signal as AbortSignal)
        return live.current.response
      },
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('Hello')
    await waitFor(() => expect(live.current).toBeDefined())
    expect(screen.getByRole('log', { name: 'Conversation' })).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText('Thinking…')).toBeInTheDocument()
    // After a lookup the dots keep moving until the answer starts.
    act(() => live.current!.push('tool', { tool: 'get_day', summary: 'sleep, 7 days' }))
    await screen.findByText('Looked up: sleep, 7 days')
    expect(document.querySelector('.fp-dots')).not.toBeNull()
    act(() => live.current!.push('token', { text: 'Partial answer' }))
    const text = await screen.findByText('Partial answer')
    expect(document.querySelector('.fp-dots')).toBeNull()
    expect(text.closest('[aria-busy="true"]')).not.toBeNull()
    act(() => {
      live.current!.push('done', { conversation_id: 'c9' })
      live.current!.close()
    })
    await waitFor(() => expect(text.closest('[aria-busy="true"]')).toBeNull())
  })

  it('Stop asks the server to stop, keeps the partial answer and frees the input', async () => {
    let signal: AbortSignal | undefined
    const live: { current?: ReturnType<typeof liveSse> } = {}
    const stopped: string[] = []
    mockFetch({
      'POST /api/chat/conversations/': (url) => {
        stopped.push(url)
        live.current!.close() // the server ends the stream once the run has stopped
        return jsonResponse(null, 204)
      },
      'POST /api/chat': (_u, init) => {
        signal = init?.signal as AbortSignal
        live.current = liveSse(signal, { 'X-Conversation-Id': 'c7', 'X-Run-Id': 'r1' })
        return live.current.response
      },
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('Long one')
    await waitFor(() => expect(live.current).toBeDefined())
    act(() => live.current!.push('token', { text: 'Half an answ' }))
    await screen.findByText('Half an answ')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('Stopped.')).toBeInTheDocument()
    expect(stopped).toEqual(['/api/chat/conversations/c7/stop'])
    expect(signal?.aborted).toBe(false)
    expect(screen.getByText('Half an answ')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('New chat stops watching but never stops the answer', async () => {
    let signal: AbortSignal | undefined
    const live: { current?: ReturnType<typeof liveSse> } = {}
    const fetchMock = mockFetch({
      'POST /api/chat': (_u, init) => {
        signal = init?.signal as AbortSignal
        live.current = liveSse(signal, { 'X-Conversation-Id': 'c8', 'X-Run-Id': 'r2' })
        return live.current.response
      },
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(
      <>
        <NewChatButton />
        <Chat />
      </>,
    )
    await ask('Long one')
    await waitFor(() => expect(live.current).toBeDefined())
    act(() => live.current!.push('token', { text: 'Still going' }))
    await screen.findByText('Still going')
    fireEvent.click(screen.getByRole('button', { name: 'New chat (test)' }))
    expect(signal?.aborted).toBe(true)
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/stop') && i?.method === 'POST')).toBe(false)
    expect(localStorage.getItem('fp.coach.away')).toContain('c8')
  })

  it('opening a chat that is still answering picks the answer up and streams on', async () => {
    const live: { current?: ReturnType<typeof liveSse> } = {}
    mockFetch({
      'GET /api/chat/conversations/c5/run': (_u, init) => {
        live.current = liveSse(init?.signal as AbortSignal, { 'X-Conversation-Id': 'c5', 'X-Run-Id': 'r5' })
        return live.current.response
      },
      'GET /api/chat/conversations/c5': () =>
        jsonResponse({ id: 'c5', title: 'Q', created_at: '', updated_at: '', running: true, messages: [{ id: 'u1', role: 'user', text: 'Earlier question' }] }),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(
      <>
        <OpenChatButton id="c5" />
        <Chat />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open chat (test)' }))
    await screen.findByText('Earlier question')
    await waitFor(() => expect(live.current).toBeDefined())
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
    act(() => live.current!.push('token', { text: 'Picked up mid-answer' }))
    await screen.findByText('Picked up mid-answer')
    act(() => {
      live.current!.push('done', { conversation_id: 'c5' })
      live.current!.close()
    })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument())
  })
})

describe('errors', () => {
  const failing = (code: string, message = 'raw') =>
    mockFetch({
      'POST /api/chat': () => sseResponse([['error', { code, message }]]),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })

  it.each([
    ['busy', /busy with other chats/],
    ['timeout', /took too long/],
    ['engine_unavailable', /isn't available right now/],
  ])('shows a friendly line for %s', async (code, text) => {
    failing(code)
    renderWithChat(<Chat />)
    await ask('hi')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(text)
    expect(alert).not.toHaveTextContent('raw')
    expect(screen.queryByRole('button', { name: 'Try Sonnet' })).not.toBeInTheDocument()
  })

  it('rate_limited offers "Try Sonnet", which asks the same question again on Sonnet', async () => {
    let n = 0
    const fetchMock = mockFetch({
      'POST /api/chat': () => (n++ === 0 ? sseResponse([['error', { code: 'rate_limited', message: 'limit' }]]) : reply()),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('Why is my recovery low?')
    fireEvent.click(await screen.findByRole('button', { name: 'Try Sonnet' }))
    expect(await screen.findByText("It's mostly sleep.")).toBeInTheDocument()
    expect(chatBody(fetchMock, 1)).toMatchObject({ message: 'Why is my recovery low?', model: 'sonnet' })
    expect(screen.getByRole('button', { name: 'Sonnet' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByText('Why is my recovery low?')).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('503 means the coach is off on this server, and the input is disabled', async () => {
    mockFetch({ 'POST /api/chat': () => jsonResponse({ detail: 'off' }, 503), 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
    renderWithChat(<Chat />)
    await ask('hi')
    await waitFor(() => expect(screen.getAllByText('The coach is turned off on this server').length).toBeGreaterThan(0))
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled()
  })

  it('a dropped connection gets a plain message', async () => {
    mockFetch({
      'POST /api/chat': () => {
        throw new TypeError('network')
      },
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('hi')
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't reach the coach/)
  })
})

describe('model switch', () => {
  it('sends Sonnet when chosen', async () => {
    const fetchMock = mockFetch({ 'POST /api/chat': () => reply(), 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
    renderWithChat(<Chat />)
    fireEvent.click(screen.getByRole('button', { name: 'Sonnet' }))
    await ask('hi')
    await screen.findByText("It's mostly sleep.")
    expect(chatBody(fetchMock).model).toBe('sonnet')
  })
})

describe('attach to chat', () => {
  it('pins show as removable chips, are never sent silently and go out with the message', async () => {
    const fetchMock = mockFetch({ 'POST /api/chat': () => reply(), 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
    renderWithChat(<Chat />)
    const attach = screen.getByRole('button', { name: 'Ask about this: Recovery · 66' })
    expect(attach).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(attach)
    const chips = screen.getByRole('group', { name: 'Attached to your next message' })
    expect(within(chips).getByText('Recovery · 66')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' })).toHaveAttribute('aria-pressed', 'true')
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/chat')).toBe(false) // nothing sent by pinning

    // Removing the chip removes it from the next message.
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove Recovery · 66' }))
    expect(screen.queryByRole('group', { name: 'Attached to your next message' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Ask about this: Recovery · 66' }))
    await ask('Why is this low?')
    await screen.findByText("It's mostly sleep.")
    expect(chatBody(fetchMock)).toEqual({
      message: 'Why is this low?',
      model: 'opus',
      context: [{ label: 'Recovery · 66', metric: 'recovery', range: 'latest night', values: { recovery_score: 66 } }],
    })
    // The sent message shows what was attached; the composer's chips are gone.
    expect(screen.queryByRole('group', { name: 'Attached to your next message' })).not.toBeInTheDocument()
    const sent = screen.getByLabelText('Attached to this message')
    expect(within(sent).getByText('Recovery · 66')).toBeInTheDocument()
  })

  it('pinning the same card twice keeps one chip', () => {
    mockFetch({})
    renderWithChat(<Chat />)
    const attach = screen.getByRole('button', { name: 'Ask about this: Recovery · 66' })
    fireEvent.click(attach)
    fireEvent.click(attach)
    expect(within(screen.getByRole('group', { name: 'Attached to your next message' })).getAllByText('Recovery · 66')).toHaveLength(1)
  })
})

describe('confirmation cards', () => {
  const action = {
    action_id: 'act-1',
    kind: 'save_coach_note',
    summary: 'Save to Coach notes as a try: In bed by 1 AM on weeknights this week.',
    details: {},
    before: null,
    after: 'In bed by 1 AM on weeknights this week.',
  }
  const withAction = () => sseResponse([['token', { text: 'Want me to save that?' }], ['confirm', action], ['done', { conversation_id: 'c1' }]])

  it('shows the exact change and writes nothing until Save is pressed', async () => {
    const fetchMock = mockFetch({
      'POST /api/chat/actions/act-1/confirm': () => jsonResponse({ status: 'done', result: {} }),
      'POST /api/chat': () => withAction(),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    const { client } = renderWithChat(<Chat />)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await ask('Save that as something to try')
    const card = await screen.findByRole('group', { name: 'Confirm this change' })
    expect(card).toHaveTextContent('In bed by 1 AM on weeknights this week.')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/actions/'))).toBe(false)
    await waitFor(() => expect(card).toHaveFocus())

    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Saved\. It's on Today under Coach notes/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/actions/act-1/confirm', { method: 'POST' })
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['coach', 'notes'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['goals'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['journal'] })
    expect(screen.getByText(/Saved\./)).toHaveFocus()
  })

  it('both buttons are disabled while the request is pending', async () => {
    let release!: (v: unknown) => void
    mockFetch({
      'POST /api/chat/actions/act-1/confirm': () => new Promise((r) => (release = r)),
      'POST /api/chat': () => withAction(),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('x')
    const card = await screen.findByRole('group', { name: 'Confirm this change' })
    fireEvent.click(within(card).getByRole('button', { name: 'Save' }))
    expect(await within(card).findByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(within(card).getByRole('button', { name: "Don't save" })).toBeDisabled()
    await act(async () => release(jsonResponse({ status: 'done', result: {} })))
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument()
  })

  it("Don't save posts reject, shows the outcome and invalidates nothing", async () => {
    const fetchMock = mockFetch({
      'POST /api/chat/actions/act-1/reject': () => jsonResponse({ status: 'rejected' }),
      'POST /api/chat': () => withAction(),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    const { client } = renderWithChat(<Chat />)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await ask('x')
    fireEvent.click(await screen.findByRole('button', { name: "Don't save" }))
    expect(await screen.findByText(/Not saved/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/actions/act-1/reject', { method: 'POST' })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['coach', 'notes'] })
  })

  it('an already decided or expired action says so', async () => {
    mockFetch({
      'POST /api/chat/actions/act-1/confirm': () => jsonResponse({}, 409),
      'POST /api/chat': () => withAction(),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('x')
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/expired, so nothing was saved/)).toBeInTheDocument()
  })

  it('a failed request keeps the card so it can be tried again', async () => {
    mockFetch({
      'POST /api/chat/actions/act-1/confirm': () => jsonResponse({}, 500),
      'POST /api/chat': () => withAction(),
      'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }),
    })
    renderWithChat(<Chat />)
    await ask('x')
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/didn't go through/)
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })
})

describe('prefill ("Ask the coach")', () => {
  it('puts the text in the message box and sends nothing', async () => {
    const fetchMock = mockFetch({})
    const { useChat } = await import('./ChatProvider')
    function Opener() {
      const { prefill } = useChat()
      return (
        <button type="button" onClick={() => prefill('Do my weekly review')}>
          open
        </button>
      )
    }
    renderWithChat(
      <>
        <Opener />
        <Composer />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Do my weekly review'))
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(0)
  })
})

describe('chat list marks (backlog 31)', () => {
  it('shows "Answering…" while a chat answers and "New answer" for one left while answering', async () => {
    localStorage.setItem('fp.coach.away', JSON.stringify(['c2']))
    mockFetch({
      'GET /api/chat/conversations': () =>
        jsonResponse({
          conversations: [
            { id: 'c1', title: 'Still going', created_at: '', updated_at: '', message_count: 1, running: true },
            { id: 'c2', title: 'Done while away', created_at: '', updated_at: '', message_count: 2, running: false },
            { id: 'c3', title: 'Old one', created_at: '', updated_at: '', message_count: 2, running: false },
          ],
        }),
    })
    renderWithChat(<HistoryList q="" onQChange={() => {}} onOpen={() => {}} />)
    const row = (title: string) => screen.getByText(title).closest('button')!
    await screen.findByText('Still going')
    expect(row('Still going')).toHaveTextContent('Answering…')
    expect(row('Done while away')).toHaveTextContent('New answer')
    expect(row('Old one')).not.toHaveTextContent(/New answer|Answering/)
  })
})
