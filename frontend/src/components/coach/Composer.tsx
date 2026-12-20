/* Message box under the conversation: pinned chips, the input, Send / Stop and the model switch. */

import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import type { ChatModel } from '../../lib/chatApi'
import { Icon } from '../icons'
import { WhyDisabled } from '../ui'
import { useChat } from './ChatProvider'
import { PinChip } from './ChatMessages'

const MODELS: { id: ChatModel; label: string }[] = [
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
]

export function Composer({ autoFocus = false }: { autoFocus?: boolean }) {
  const { pins, pinNotice, unpin, send, stop, status, model, setModel, coachOff, draft, clearDraft } = useChat()
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const streaming = status === 'streaming'
  const disabled = coachOff
  // Why Send is off (lasting reasons only), first match wins.
  const sendWhy = coachOff
    ? 'The coach is turned off on this server.'
    : status !== 'idle'
      ? 'Wait for the coach to finish answering.'
      : !text.trim() && 'Type a message first.'

  useEffect(() => {
    if (autoFocus) area.current?.focus()
  }, [autoFocus])

  // Text handed over by "Ask the coach" is placed in the box, never sent.
  useEffect(() => {
    if (draft === null) return
    setText(draft)
    clearDraft()
    area.current?.focus()
  }, [draft, clearDraft])

  // Grow with the text, up to about five lines.
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }, [text])

  const submit = () => {
    if (!text.trim() || status !== 'idle' || disabled) return
    const t = text
    setText('')
    void send(t)
  }
  // On a touch screen the keyboard's return key adds a new line; Send is the button.
  // With a real keyboard, Enter sends and Shift+Enter adds a new line.
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !touch && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="fp-composer mx-auto grid w-full max-w-[760px] gap-2 border-t border-border px-3 pt-2.5 pb-3">
      {pins.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Attached to your next message">
          {pins.map((p, i) => (
            <PinChip key={`${p.label}-${i}`} label={p.label} onRemove={() => unpin(i)} />
          ))}
        </div>
      )}
      {pinNotice && (
        <p role="status" className="m-0 text-sm text-warn-text">
          {pinNotice}
        </p>
      )}
      {coachOff && (
        <p role="status" className="m-0 text-sm font-semibold text-warn-text">
          The coach is turned off on this server
        </p>
      )}
      <div className="flex items-end gap-2 rounded-[14px] border border-border bg-bg py-1.5 pr-1.5 pl-3">
        <textarea
          ref={area}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Ask about your data…"
          aria-label="Message"
          enterKeyHint={touch ? 'enter' : 'send'}
          className="max-h-[120px] min-h-11 flex-1 resize-none self-center border-0 bg-transparent py-2.5 text-[1rem] leading-6 outline-none disabled:opacity-60"
        />
        {streaming ? (
          <button
            type="button"
            onClick={stop}
            aria-label="Stop"
            className="grid size-11 shrink-0 place-items-center rounded-[10px] border border-rule-strong bg-surface text-fg hover:bg-surface-2"
          >
            <Icon name="stop" size={20} />
          </button>
        ) : (
          <WhyDisabled reason={sendWhy} align="end" dim={false}>
            <button
              type="button"
              onClick={submit}
              aria-label="Send"
              className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-main-text text-on-main aria-disabled:bg-track aria-disabled:text-fg-muted"
            >
              <Icon name="send" size={20} />
            </button>
          </WhyDisabled>
        )}
      </div>
      {/* Phones: no model switch or hint, to keep the conversation as tall as possible (the last pick stays). */}
      <div className="hidden flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-fg-muted md:flex">
        <span>Attached cards are shown before sending</span>
        <div role="group" aria-label="Model" className="flex overflow-hidden rounded-full border border-border">
          {MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={model === m.id}
              disabled={streaming}
              onClick={() => setModel(m.id)}
              className={`min-h-11 px-3.5 font-semibold disabled:opacity-60 ${model === m.id ? 'bg-surface-2 text-fg' : 'bg-transparent text-fg-muted hover:text-fg'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
