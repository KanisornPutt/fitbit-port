/* Coach chat API (R4-12 … R4-16). POST /api/chat starts an answer on the server and
   streams it as server-sent events; fetch is used (not EventSource) because the request
   has a body. The answer belongs to the server (backlog 31): dropping the stream only
   stops watching it, `watchRun` re-attaches and `stopRun` (the Stop button) stops it.
   Contract: side-session-notes/phase6-contract.md. */

export type ChatModel = 'opus' | 'sonnet'

/** One pinned widget (R4-13): compact, the card's visible numbers. */
export type PinnedItem = {
  label: string
  metric?: string
  range?: string
  values: Record<string, string | number | null> | (string | number | null)[]
}

export type ToolLine = { tool: string; summary: string }

export type ActionStatus = 'pending' | 'done' | 'rejected' | 'expired'

export type ChatActionData = {
  action_id: string
  kind: 'save_coach_note' | 'update_coach_note' | 'set_goal' | 'log_journal' | string
  summary: string
  details?: unknown
  before?: unknown
  after?: unknown
  status?: ActionStatus
}

export type ChatErrorData = { code: string; message: string }

export type DoneData = {
  session_id?: string
  num_turns?: number
  cap_reached?: boolean
  terminal_reason?: string
  conversation_id?: string
  tool_count?: number
}

export type ChatEvent =
  | { type: 'started'; conversationId: string; runId: string }
  | { type: 'token'; text: string }
  | { type: 'tool'; tool: string; summary: string }
  | { type: 'confirm'; action: ChatActionData }
  | { type: 'done'; data: DoneData }
  | { type: 'error'; error: ChatErrorData }

export class ChatHttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Splits an SSE byte stream into events. Exported for tests. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const parse = (block: string): ChatEvent | null => {
    let name = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) name = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (!data.length) return null
    let json: Record<string, unknown>
    try {
      json = JSON.parse(data.join('\n'))
    } catch {
      return null
    }
    switch (name) {
      case 'token':
        return typeof json.text === 'string' ? { type: 'token', text: json.text } : null
      case 'tool':
        return { type: 'tool', tool: String(json.tool ?? ''), summary: String(json.summary ?? '') }
      case 'confirm':
        return { type: 'confirm', action: { ...(json as unknown as ChatActionData), status: 'pending' } }
      case 'done':
        return { type: 'done', data: json as DoneData }
      case 'error':
        return { type: 'error', error: { code: String(json.code ?? 'error'), message: String(json.message ?? '') } }
      default:
        return null
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = parse(buf.slice(0, i))
        buf = buf.slice(i + 2)
        if (ev) yield ev
      }
    }
    buf += decoder.decode()
    if (buf.trim()) {
      const ev = parse(buf)
      if (ev) yield ev
    }
  } finally {
    reader.releaseLock?.()
  }
}

export type SendBody = { message: string; conversation_id?: string; model?: ChatModel; context?: PinnedItem[] }

async function* fromResponse(res: Response): AsyncGenerator<ChatEvent> {
  if (!res.ok) throw new ChatHttpError(res.status, `Chat failed (${res.status})`)
  if (!res.body) throw new ChatHttpError(res.status, 'The coach sent no answer')
  const conversationId = res.headers?.get('X-Conversation-Id')
  const runId = res.headers?.get('X-Run-Id')
  if (conversationId && runId) yield { type: 'started', conversationId, runId }
  yield* readEvents(res.body)
}

/** Starts a chat turn. Throws ChatHttpError for a non-2xx answer (503 = coach off,
    409 = this chat is still answering). The first event names the conversation. */
export async function* streamChat(body: SendBody, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  })
  yield* fromResponse(res)
}

/** Re-attach to an answer still being written (or just finished), from its start.
    Throws ChatHttpError 404 when the chat isn't answering. */
export async function* watchRun(conversationId: string, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}/run`, {
    headers: { Accept: 'text/event-stream' },
    signal,
  })
  yield* fromResponse(res)
}

/** Stop: the only thing that ends an answer early. Resolves once the partial answer is saved. */
export async function stopRun(conversationId: string): Promise<void> {
  const res = await fetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}/stop`, { method: 'POST' })
  if (!res.ok) throw new ChatHttpError(res.status, `Couldn't stop the answer (${res.status})`)
}

/* ---------- History (R4-15) ---------- */

export type ConversationSummary = {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
  model?: string | null
  /** The coach is still writing an answer in this chat. */
  running?: boolean
}

export type StoredMessage = {
  id: number | string
  role: 'user' | 'assistant'
  text: string
  created_at?: string
  context?: PinnedItem[]
  tools?: ToolLine[]
  actions?: ChatActionData[]
  cap_reached?: boolean
  error?: ChatErrorData
  aborted?: boolean
}

export type StoredConversation = {
  id: string
  title: string
  created_at: string
  updated_at: string
  messages: StoredMessage[]
  running?: boolean
}

export async function fetchConversations(q = '', limit = 50): Promise<{ conversations: ConversationSummary[] }> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (q.trim()) params.set('q', q.trim())
  const res = await fetch(`/api/chat/conversations?${params}`)
  if (!res.ok) throw new Error(`Chat history failed (${res.status})`)
  const data = await res.json()
  if (!Array.isArray(data?.conversations)) throw new Error('unexpected chat history')
  return data
}

export async function fetchConversation(id: string): Promise<StoredConversation> {
  const res = await fetch(`/api/chat/conversations/${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error(`Couldn't open that chat (${res.status})`)
  return res.json()
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await fetch(`/api/chat/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok && res.status !== 404) throw new Error(`Couldn't delete the chat (${res.status})`)
}

export async function deleteAllConversations(): Promise<void> {
  const res = await fetch('/api/chat/conversations', { method: 'DELETE' })
  if (!res.ok) throw new Error(`Couldn't delete the chats (${res.status})`)
}

/* ---------- Confirmation cards (R4-14) ---------- */

export async function decideAction(id: string, decision: 'confirm' | 'reject'): Promise<{ status: string }> {
  const res = await fetch(`/api/chat/actions/${encodeURIComponent(id)}/${decision}`, { method: 'POST' })
  if (res.status === 409 || res.status === 404) throw new ChatHttpError(res.status, 'expired')
  if (!res.ok) throw new ChatHttpError(res.status, `Couldn't ${decision} that (${res.status})`)
  return res.json()
}

/* ---------- Usage meter (R4-16) ---------- */

export type UsageDay = { date: string; chats: number; digests: number; page_notes?: number; weekly_reviews?: number; turns: number; tool_calls?: number }

export async function fetchChatUsage(days = 14): Promise<{ days: number; daily: UsageDay[] }> {
  const res = await fetch(`/api/chat/usage?days=${days}`)
  if (!res.ok) throw new Error(`Usage failed (${res.status})`)
  const data = await res.json()
  if (!Array.isArray(data?.daily)) throw new Error('unexpected usage')
  return data
}
