import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatProvider } from '../components/coach/ChatProvider'
import { DockedPanel } from '../components/coach/CoachPanel'
import { jsonResponse, makeClient, mockFetch } from '../components/coach/testUtils'
import { Coach } from './Coach'

const LIST = [
  { id: 'c2', title: 'How did I sleep this past week?', created_at: '2026-12-06T09:00:00+00:00', updated_at: '2026-12-06T09:05:00+00:00', message_count: 2, model: 'opus' },
  { id: 'c1', title: 'Compare this week’s HRV to last week', created_at: '2026-12-04T09:00:00+00:00', updated_at: '2026-12-04T09:05:00+00:00', message_count: 2, model: 'sonnet' },
]

const CONVERSATION = {
  id: 'c2',
  title: LIST[0].title,
  created_at: LIST[0].created_at,
  updated_at: LIST[0].updated_at,
  messages: [
    { id: 1, role: 'user', text: 'How did I sleep this past week?', context: [{ label: 'Sleep · past seven nights', values: { avg_7d: '6h 40m' } }] },
    {
      id: 2,
      role: 'assistant',
      text: 'Pretty steady.\n\n- Average: 6h 40m',
      tools: [{ tool: 'get_metric_trend', summary: 'sleep, 7 days' }],
      actions: [
        { action_id: 'a1', kind: 'save_coach_note', summary: 'Save a note', status: 'done' },
        { action_id: 'a2', kind: 'set_goal', summary: 'Set a goal of 9,000 steps', status: 'pending' },
        { action_id: 'a3', kind: 'log_journal', summary: 'Log mood', status: 'rejected' },
      ],
    },
    { id: 3, role: 'user', text: 'And now?' },
    { id: 4, role: 'assistant', text: '', error: { code: 'busy', message: 'busy' } },
  ],
}

function routes(overrides: Record<string, () => unknown> = {}) {
  return mockFetch({
    'GET /api/chat/conversations/c2': () => jsonResponse(CONVERSATION),
    'GET /api/chat/conversations': (url) => {
      const q = new URL(url, 'http://x').searchParams.get('q')
      return jsonResponse({ conversations: q ? LIST.filter((c) => c.title.toLowerCase().includes(q.toLowerCase())) : LIST })
    },
    ...overrides,
  })
}

/** The list item that opens a chat (not its delete button). */
const openItem = (title: string) => ({ name: (n: string) => n.endsWith(title) && !n.startsWith('Delete chat') })

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}

function renderPage(path = '/coach') {
  return render(
    <QueryClientProvider client={makeClient()}>
      <MemoryRouter initialEntries={[path]}>
        <ChatProvider>
          <Routes>
            <Route path="/coach" element={<Coach />} />
          </Routes>
          <Where />
        </ChatProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  window.innerWidth = 1280
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.innerWidth = 1024
})

describe('Coach page', () => {
  it('lists the chats on the left and the conversation beside them', async () => {
    routes()
    renderPage()
    const list = await screen.findByRole('complementary', { name: 'Your chats' })
    expect(await within(list).findByText('How did I sleep this past week?')).toBeInTheDocument()
    expect(within(list).getByText('Compare this week’s HRV to last week')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Coach' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })

  it('opening a chat renders its stored messages, tool line, pins and action outcomes', async () => {
    routes()
    renderPage()
    fireEvent.click(await screen.findByRole('button', openItem('How did I sleep this past week?')))
    const log = await screen.findByRole('log', { name: 'Conversation' })
    expect(await within(log).findByText('Pretty steady.')).toBeInTheDocument()
    expect(within(log).getByText('Looked up: sleep, 7 days')).toBeInTheDocument()
    expect(within(log).getByRole('listitem')).toHaveTextContent('Average: 6h 40m')
    expect(within(log).getByText('Sleep · past seven nights')).toBeInTheDocument() // the pin it was sent with
    expect(within(log).getByText(/Saved\. It's on Today under Coach notes/)).toBeInTheDocument() // done
    expect(within(log).getByText(/Not saved/)).toBeInTheDocument() // rejected
    expect(within(log).getByRole('button', { name: 'Save' })).toBeInTheDocument() // still pending
    expect(within(log).getByRole('alert')).toHaveTextContent(/busy with other chats/)
  })

  it('searches the history from the box and keeps the term in ?q=', async () => {
    const fetchMock = routes()
    renderPage('/coach?q=hrv')
    const box = await screen.findByRole('searchbox', { name: 'Search your chats' })
    expect(box).toHaveValue('hrv')
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=hrv'))).toBe(true))
    const list = screen.getByRole('complementary', { name: 'Your chats' })
    expect(await within(list).findByText('Compare this week’s HRV to last week')).toBeInTheDocument()
    expect(within(list).queryByText('How did I sleep this past week?')).not.toBeInTheDocument()

    fireEvent.change(box, { target: { value: 'nothing here' } })
    expect(screen.getByTestId('where')).toHaveTextContent('/coach?q=nothing+here')
    expect(await within(list).findByText(/No chats match “nothing here”/)).toBeInTheDocument()
    fireEvent.change(box, { target: { value: '' } })
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/coach$/)
  })

  it('deleting asks first, then removes the chat and refreshes the list', async () => {
    let remaining = [...LIST]
    const fetchMock = routes({
      'GET /api/chat/conversations': () => jsonResponse({ conversations: remaining }),
      'DELETE /api/chat/conversations/c1': () => {
        remaining = remaining.filter((c) => c.id !== 'c1')
        return { ok: true, status: 204, json: async () => ({}) }
      },
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Delete chat: Compare this week/ }))
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'DELETE')).toBe(false)
    expect(screen.getByText(/Delete this chat\?/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.queryByText(/Delete this chat\?/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Delete chat: Compare this week/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Compare this week’s HRV to last week')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/conversations/c1', { method: 'DELETE' })
    expect(screen.getByText('How did I sleep this past week?')).toBeInTheDocument()
  })

  it('deleting the open chat empties the conversation; New chat starts a blank one', async () => {
    let remaining = [...LIST]
    routes({
      'GET /api/chat/conversations': () => jsonResponse({ conversations: remaining }),
      'DELETE /api/chat/conversations/c2': () => {
        remaining = remaining.filter((c) => c.id !== 'c2')
        return { ok: true, status: 204, json: async () => ({}) }
      },
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', openItem('How did I sleep this past week?')))
    await screen.findByText('Pretty steady.')
    fireEvent.click(screen.getByRole('button', { name: /Delete chat: How did I sleep/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Pretty steady.')).not.toBeInTheDocument())
    expect(screen.getByText('Ask about your own data')).toBeInTheDocument()
  })

  it('New chat clears the conversation', async () => {
    routes()
    renderPage()
    fireEvent.click(await screen.findByRole('button', openItem('How did I sleep this past week?')))
    await screen.findByText('Pretty steady.')
    fireEvent.click(screen.getAllByRole('button', { name: 'New chat' })[0])
    expect(screen.queryByText('Pretty steady.')).not.toBeInTheDocument()
    expect(screen.getByText('Ask about your own data')).toBeInTheDocument()
  })
})

describe('history overlay in the panel', () => {
  function renderPanel() {
    return render(
      <QueryClientProvider client={makeClient()}>
        <MemoryRouter>
          <ChatProvider>
            <DockedPanel />
          </ChatProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('opens over the chat with a search box, opens a chat, and closes', async () => {
    const fetchMock = routes()
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Chat history' }))
    const overlay = screen.getByRole('region', { name: 'Chat history' })
    await waitFor(() => expect(within(overlay).getByRole('searchbox')).toHaveFocus())
    expect(await within(overlay).findByText('How did I sleep this past week?')).toBeInTheDocument()

    fireEvent.change(within(overlay).getByRole('searchbox'), { target: { value: 'hrv' } })
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('q=hrv'))).toBe(true))
    fireEvent.change(within(overlay).getByRole('searchbox'), { target: { value: '' } })

    fireEvent.click(await within(overlay).findByRole('button', openItem('How did I sleep this past week?')))
    expect(await screen.findByText('Pretty steady.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Chat history' })).not.toBeInTheDocument()
  })

  it('Escape closes just the overlay', async () => {
    routes()
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Chat history' }))
    const overlay = screen.getByRole('region', { name: 'Chat history' })
    fireEvent.keyDown(within(overlay).getByRole('searchbox'), { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Chat history' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })

  it('says so when there are no chats yet', async () => {
    routes({ 'GET /api/chat/conversations': () => jsonResponse({ conversations: [] }) })
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Chat history' }))
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument()
  })
})
