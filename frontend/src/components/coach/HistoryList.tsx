/* Chat history (R4-15): a searchable list of stored conversations, newest first, each one
   openable and deletable (after a confirmation). Used by the panel's history overlay and by
   the chat list on the Coach page. */

import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { type ConversationSummary, fetchConversations } from '../../lib/chatApi'
import { useAwayChats } from '../../lib/chatMarks'
import { formatDay, localDateKey } from '../../lib/dates'
import { Icon } from '../icons'
import { TypingDots } from './CoachWriting'
import { useChat } from './ChatProvider'

/** "Today" or "Sun, Dec 6" for a stored timestamp (no zone = UTC). */
export function whenLabel(iso: string, now: Date = new Date()): string {
  const hasZone = /(Z|[+-]\d\d:?\d\d)$/.test(iso)
  const d = new Date(hasZone ? iso : `${iso.replace(' ', 'T')}Z`)
  if (Number.isNaN(d.getTime())) return ''
  return localDateKey(d) === localDateKey(now) ? 'Today' : formatDay(d)
}

export function HistoryList({
  q,
  onQChange,
  onOpen,
  autoFocusSearch = false,
}: {
  q: string
  onQChange: (q: string) => void
  onOpen: (id: string) => void
  autoFocusSearch?: boolean
}) {
  const { conversationId, removeConversation } = useChat()
  const away = useAwayChats()
  const [debounced, setDebounced] = useState(q)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 200)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    if (autoFocusSearch) search.current?.focus()
  }, [autoFocusSearch])

  const list = useQuery({
    queryKey: ['chat', 'conversations', debounced.trim()],
    queryFn: () => fetchConversations(debounced),
    staleTime: 0,
    // While a chat is still answering, check again so its mark turns into "new answer".
    refetchInterval: (query) => (query.state.data?.conversations.some((c) => c.running) ? 3000 : false),
  })
  const items = list.data?.conversations ?? []

  const remove = async (c: ConversationSummary) => {
    setProblem(null)
    try {
      await removeConversation(c.id)
      setConfirming(null)
    } catch {
      setProblem("Couldn't delete that chat. Try again.")
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-3">
        <label className="sr-only" htmlFor="chat-search">
          Search your chats
        </label>
        <div className="flex items-center gap-2 rounded-[10px] border border-border bg-bg px-2.5">
          <Icon name="search" size={18} className="text-fg-muted" />
          <input
            ref={search}
            id="chat-search"
            type="search"
            value={q}
            onChange={(e) => onQChange(e.target.value)}
            placeholder="Search your chats…"
            className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-[1rem] outline-none"
          />
        </div>
      </div>
      {problem && (
        <p role="alert" className="m-0 px-3.5 pb-2 text-sm font-semibold text-warn-text">
          {problem}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-live="polite">
        {list.isLoading && <p className="m-0 px-3.5 py-2 text-fg-muted">Loading your chats…</p>}
        {list.isError && (
          <p role="alert" className="m-0 px-3.5 py-2 font-semibold text-warn-text">
            Couldn't load your chats.
          </p>
        )}
        {list.data && items.length === 0 && (
          <p className="m-0 px-3.5 py-2 text-fg-muted">{debounced.trim() ? `No chats match “${debounced.trim()}”.` : 'No chats yet.'}</p>
        )}
        <ul className="m-0 list-none p-0">
          {items.map((c) => (
            <li key={c.id} className={`border-b border-border ${c.id === conversationId ? 'bg-main-tint' : ''}`}>
              {confirming === c.id ? (
                <div className="grid gap-1 px-3.5 py-2">
                  <p className="m-0 text-sm text-fg-muted">Delete this chat? It can't be brought back.</p>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => remove(c)} className="group inline-flex min-h-11 items-center">
                      <span className="rounded-lg bg-attention-text px-3 py-1 text-sm font-semibold text-bg">Delete</span>
                    </button>
                    <button type="button" onClick={() => setConfirming(null)} className="group inline-flex min-h-11 items-center">
                      <span className="rounded-lg border border-rule-strong bg-surface px-3 py-1 text-sm font-semibold group-hover:bg-surface-2">
                        Keep
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-stretch">
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    aria-current={c.id === conversationId ? 'true' : undefined}
                    className="min-h-11 min-w-0 flex-1 px-3.5 py-2.5 text-left hover:bg-surface-2"
                  >
                    <span className="flex items-center gap-2 text-sm text-fg-muted">
                      {whenLabel(c.updated_at)}
                      {c.running ? (
                        <span className="inline-flex items-center gap-1.5 text-main-text">
                          <TypingDots />
                          <span>Answering…</span>
                        </span>
                      ) : (
                        away.has(c.id) &&
                        c.id !== conversationId && (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-main-text">
                            <span aria-hidden="true" className="size-2 rounded-full bg-main" />
                            <span>New answer</span>
                          </span>
                        )
                      )}
                    </span>
                    <span className="block [overflow-wrap:anywhere]">{c.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(c.id)}
                    aria-label={`Delete chat: ${c.title}`}
                    className="grid w-11 shrink-0 place-items-center text-fg-muted hover:bg-surface-2 hover:text-fg"
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
