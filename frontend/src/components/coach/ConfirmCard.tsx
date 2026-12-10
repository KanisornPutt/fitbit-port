/* A write the coach proposed (R4-14): shown exactly as it would be saved. Nothing is written
   until Save is pressed. Focus moves to the card when it appears and to the outcome line
   when it has been decided. */

import { useEffect, useRef } from 'react'
import { useChat, type ActionState } from './ChatProvider'

/** A stored value in plain words: text as is, objects as "key: value" pairs. */
export function describeValue(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(describeValue).filter(Boolean).join(', ')
  return Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => x !== null && x !== undefined && x !== '')
    .map(([k, x]) => `${k.replace(/_/g, ' ')}: ${describeValue(x)}`)
    .join(' · ')
}

const DONE_COPY: Record<string, string> = {
  save_coach_note: "Saved. It's on Today under Coach notes.",
  update_coach_note: 'Updated. See it on Today under Coach notes.',
  set_goal: 'Saved. See it on Goals.',
  log_journal: "Saved to your journal.",
}

export function ConfirmCard({ messageId, action }: { messageId: string; action: ActionState }) {
  const { decide } = useChat()
  const card = useRef<HTMLDivElement>(null)
  const outcome = useRef<HTMLParagraphElement>(null)
  const pending = action.status === 'pending'

  const appearedPending = useRef(pending)
  const decideNow = (kind: 'confirm' | 'reject') => decide(messageId, action.action_id, kind)

  // Only when the card first appears, and never while the user is in the middle of typing.
  useEffect(() => {
    if (!appearedPending.current) return
    const active = document.activeElement
    const typing = active instanceof HTMLTextAreaElement && active.value.trim() !== ''
    if (!typing) card.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (!pending) outcome.current?.focus({ preventScroll: true })
  }, [pending])

  if (!pending) {
    const text =
      action.status === 'done'
        ? (DONE_COPY[action.kind] ?? 'Saved.')
        : action.status === 'rejected'
          ? "Not saved. I won't change anything."
          : 'This request expired, so nothing was saved.'
    return (
      // RM-06: the outcome fades in where the card was (a user-initiated change, so no layout-shift cost).
      <div className="fp-fade-fast mt-1.5">
        <p ref={outcome} tabIndex={-1} role="status" className="m-0 text-[0.9375rem] text-fg outline-none">
          {text}
        </p>
      </div>
    )
  }

  const before = describeValue(action.before)
  const after = describeValue(action.after)
  // A new note is fully described by the summary line; repeating its fields reads as noise.
  const showAfter = after && action.kind !== 'save_coach_note' && !action.summary.includes(after)
  return (
    <div
      ref={card}
      tabIndex={-1}
      role="group"
      aria-label="Confirm this change"
      className="fp-rise-in mt-1.5 grid gap-2 rounded-[14px] border border-main bg-surface p-3 outline-none"
    >
      <p className="m-0 font-semibold">{action.summary}</p>
      {before && (
        <p className="m-0 text-sm text-fg-muted">
          <span className="font-semibold">Now:</span> {before}
        </p>
      )}
      {showAfter && (
        <p className="m-0 text-sm text-fg-muted">
          <span className="font-semibold">Will be:</span> {after}
        </p>
      )}
      <p className="m-0 text-sm text-fg-muted">Nothing is saved until you press Save.</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={action.busy}
          onClick={() => decideNow('confirm')}
          className="min-h-11 rounded-xl bg-main-text px-4 font-semibold text-on-main disabled:cursor-not-allowed disabled:bg-track disabled:text-fg-muted"
        >
          {action.busy ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          disabled={action.busy}
          onClick={() => decideNow('reject')}
          className="min-h-11 rounded-xl border border-rule-strong bg-surface px-4 font-semibold hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Don't save
        </button>
      </div>
      {action.problem && (
        <p role="alert" className="m-0 text-sm font-semibold text-warn-text">
          {action.problem}
        </p>
      )}
    </div>
  )
}
