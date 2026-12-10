/* The conversation itself: bubbles, the "Looked up" line, the coach's casual text with "- "
   bullets as a list (same parser as the Coach notes card), error notes and confirmation cards. */

import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from '../../lib/motion'
import { Icon } from '../icons'
import { BulletItem, parseNote } from '../today/CoachNotesCard'
import { type ChatMessage, useChat } from './ChatProvider'
import { ConfirmCard } from './ConfirmCard'

export function PinChip({ label, onRemove }: { label: string; onRemove?: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-surface py-0.5 pr-1 pl-2.5 text-sm font-semibold">
      <Icon name="pin" size={14} className="text-fg-muted" />
      <span className="min-w-0 truncate">{label}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label}`}
          className="grid size-11 shrink-0 place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
        >
          <Icon name="close" size={14} />
        </button>
      ) : (
        <span className="w-1.5" />
      )}
    </span>
  )
}

const blocksOf = (t: string) => parseNote(t).map((b) => (b.type === 'p' ? b.text : b.items))

const isSourcesLabel = (t: string) => /^sources?:?$/i.test(t.trim())

/** RM-05: while a reply streams, text appended since the last render fades in. A paragraph
    that grew fades only its new tail; a new paragraph or list item fades whole. History
    (`stream` false) and reduced motion never fade. Fading is per paragraph / list item, not
    per character run inside list items: a growing item appears as is. */
function ChatText({ text, stream = false }: { text: string; stream?: boolean }) {
  const blocks = parseNote(text)
  const reduced = useReducedMotion()
  const fade = stream && !reduced
  // The blocks of the text before the latest change (empty on first mount while streaming).
  const [seen, setSeen] = useState<{ text: string; before: (string | string[])[] | null }>({ text, before: fade ? [] : null })
  if (seen.text !== text) setSeen({ text, before: fade ? blocksOf(seen.text) : null })
  const before = fade ? seen.before : null
  const para = (i: number, t: string) => {
    const old = before?.[i]
    if (!before) return t
    if (typeof old !== 'string') return <span className="fp-fade-fast">{t}</span>
    if (!t.startsWith(old) || t.length === old.length) return t
    return (
      <>
        {old}
        <span key={old.length} className="fp-fade-fast">
          {t.slice(old.length)}
        </span>
      </>
    )
  }
  const itemFresh = (i: number, j: number) => !!before && !(Array.isArray(before[i]) && j < (before[i] as string[]).length)
  return (
    <div className="grid gap-2">
      {blocks.map((b, i) =>
        // "Sources:" + its list: a quiet footnote under the answer.
        b.type === 'p' && isSourcesLabel(b.text) ? null : b.type === 'ul' && i > 0 && blocks[i - 1].type === 'p' && isSourcesLabel((blocks[i - 1] as { text: string }).text) ? (
          <div key={i} className="mt-1 border-t border-border pt-2">
            <p className="m-0 mb-1 text-xs font-semibold tracking-[0.08em] text-fg-muted uppercase">Sources</p>
            <ul className="m-0 grid list-none gap-0.5 p-0 text-sm leading-snug text-fg-muted tabular-nums">
              {b.items.map((item, j) => (
                <BulletItem key={j} text={item} fresh={itemFresh(i, j)} />
              ))}
            </ul>
          </div>
        ) : b.type === 'p' ? (
          <p key={i} className="m-0 leading-relaxed text-fg">
            {para(i, b.text)}
          </p>
        ) : (
          <ul key={i} className="m-0 grid list-none gap-0.5 p-0 text-[0.9375rem] leading-snug text-fg tabular-nums">
            {b.items.map((item, j) => (
              <BulletItem key={j} text={item} fresh={itemFresh(i, j)} />
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

const ERROR_COPY: Record<string, string> = {
  rate_limited: "You've reached your plan's usage limit for now. It frees up on its own, so you can try again later.",
  busy: 'The coach is busy with other chats. Try again in a moment.',
  timeout: 'That took too long, so it was stopped. Try a narrower question.',
  engine_unavailable: "The coach isn't available right now. Check that Claude Code is installed and signed in on this computer.",
  coach_off: 'The coach is turned off on this server',
  network: "Couldn't reach the coach. Check that the app is running, then try again.",
}

function ErrorNote({ message, last }: { message: ChatMessage; last: boolean }) {
  const { model, status, retryWith } = useChat()
  const err = message.error!
  const copy = ERROR_COPY[err.code] ?? (err.message || 'Something went wrong with that answer.')
  const canSonnet = last && err.code === 'rate_limited' && model === 'opus' && status === 'idle'
  return (
    <div role="alert" className="mt-2 grid gap-2 rounded-xl border border-warn bg-warn-bg p-3 text-[0.9375rem]">
      <p className="m-0">{copy}</p>
      {canSonnet && (
        <button
          type="button"
          onClick={() => retryWith('sonnet')}
          className="min-h-11 justify-self-start rounded-full border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2"
        >
          Try Sonnet
        </button>
      )}
    </div>
  )
}

function ToolLine({ message }: { message: ChatMessage }) {
  const lines = [...new Set(message.tools.map((t) => t.summary.trim() || t.tool).filter(Boolean))]
  const thinking = message.streaming && !message.text && lines.length === 0
  if (!lines.length && !thinking) return null
  return (
    <div className="mb-1.5 flex items-center gap-1.5 text-sm text-fg-muted">
      {thinking ? (
        <span aria-hidden="true" className="fp-dots flex shrink-0 gap-[3px]">
          <span className="size-1.5 rounded-full bg-main" />
          <span className="size-1.5 rounded-full bg-main" />
          <span className="size-1.5 rounded-full bg-main" />
        </span>
      ) : (
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-main" />
      )}
      <span className="min-w-0">{thinking ? 'Thinking…' : `Looked up: ${lines.join(' · ')}`}</span>
    </div>
  )
}

function Bubble({ message, last }: { message: ChatMessage; last: boolean }) {
  if (message.role === 'user') {
    return (
      <div className="max-w-[85%] self-end rounded-[14px_14px_4px_14px] bg-main-tint px-3 py-2">
        {message.context && message.context.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5" aria-label="Attached to this message">
            {message.context.map((c, i) => (
              <PinChip key={i} label={c.label} />
            ))}
          </div>
        )}
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p>
      </div>
    )
  }
  return (
    <div className="max-w-[95%] self-start" aria-busy={message.streaming || undefined}>
      <ToolLine message={message} />
      {message.text && <ChatText text={message.text} stream={message.streaming} />}
      {message.actions.map((a) => (
        <ConfirmCard key={a.action_id} messageId={message.id} action={a} />
      ))}
      {message.aborted && <p className="m-0 mt-1.5 text-sm text-fg-muted">Stopped.</p>}
      {message.capReached && (
        <p className="m-0 mt-1.5 text-sm text-fg-muted">
          I stopped at my limit of lookups for one question, so some things may not be checked.
        </p>
      )}
      {message.error && <ErrorNote message={message} last={last} />}
    </div>
  )
}

export function ChatMessages() {
  const { messages, status, loadError } = useChat()
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  // Follow new text unless the reader has scrolled up.
  useEffect(() => {
    const el = box.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  })

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Conversation"
        className="mx-auto flex w-full max-w-[760px] flex-col gap-3 p-3.5"
      >
        {status === 'loading' && <p className="m-0 text-fg-muted">Opening the chat…</p>}
        {loadError && (
          <p role="alert" className="m-0 font-semibold text-warn-text">
            {loadError}
          </p>
        )}
        {messages.length === 0 && status !== 'loading' && (
          <div className="grid gap-1.5 py-6 text-fg-muted">
            <p className="m-0 font-heading text-lg font-bold text-fg">Ask about your own data</p>
            <p className="m-0">
              Try “How did I sleep this past week?” or press “Ask” on a card to bring its numbers into the chat.
            </p>
          </div>
        )}
        {messages.map((m, i) => (
          <Bubble key={m.id} message={m} last={i === messages.length - 1} />
        ))}
      </div>
    </div>
  )
}
