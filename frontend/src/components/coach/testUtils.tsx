/* Test helpers for the coach chat: a fetch mock with server-sent-event bodies, and a wrapper
   with the providers the chat needs. Not a test file itself. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import { ChatProvider, useChat } from './ChatProvider'

const enc = new TextEncoder()
const frame = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`

export type SseEvent = [name: string, data: unknown]

/** A complete event stream. */
export function sseResponse(events: SseEvent[], status = 200) {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const [n, d] of events) c.enqueue(enc.encode(frame(n, d)))
      c.close()
    },
  })
  return { ok: status < 300, status, body, json: async () => ({}) }
}

/** A stream the test feeds by hand; aborting the request errors it, as fetch would. */
export function liveSse(signal?: AbortSignal, headers?: Record<string, string>) {
  let ctl!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctl = c
    },
  })
  signal?.addEventListener('abort', () => {
    try {
      ctl.error(new DOMException('Aborted', 'AbortError'))
    } catch {
      /* already closed */
    }
  })
  return {
    response: { ok: true, status: 200, body, json: async () => ({}), headers: headers ? new Headers(headers) : undefined },
    push: (name: string, data: unknown) => ctl.enqueue(enc.encode(frame(name, data))),
    close: () => ctl.close(),
  }
}

export const jsonResponse = (data: unknown, status = 200) => ({ ok: status < 300, status, json: async () => data, body: null })

type Handler = (url: string, init?: RequestInit) => unknown | Promise<unknown>

/** Routes fetch by "METHOD /path-prefix"; unknown calls answer 404. Returns the mock for assertions. */
export function mockFetch(routes: Record<string, Handler>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    const keys = Object.keys(routes).sort((a, b) => b.length - a.length)
    const key = keys.find((k) => {
      const [m, p] = k.split(' ')
      return m === method && url.split('?')[0].startsWith(p)
    })
    if (!key) return jsonResponse({}, 404)
    return routes[key](url, init)
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

export function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

export function renderWithChat(ui: ReactElement, { path = '/today', client = makeClient() } = {}) {
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <ChatProvider>{ui}</ChatProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

/** The JSON body of the nth POST /api/chat. */
export function chatBody(fn: ReturnType<typeof vi.fn>, n = 0) {
  const calls = fn.mock.calls.filter(([u, i]) => String(u) === '/api/chat' && i?.method === 'POST')
  return JSON.parse(calls[n][1].body as string)
}

/** Test-only buttons for the chat's New chat and open-a-chat actions. */
export function NewChatButton() {
  const { newChat } = useChat()
  return (
    <button type="button" onClick={newChat}>
      New chat (test)
    </button>
  )
}

export function OpenChatButton({ id }: { id: string }) {
  const { openConversation } = useChat()
  return (
    <button type="button" onClick={() => void openConversation(id)}>
      Open chat (test)
    </button>
  )
}
