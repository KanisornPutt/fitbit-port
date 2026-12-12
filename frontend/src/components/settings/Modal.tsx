/* A modal dialog shell for the backup dialogs (R8-08/R8-09): role=dialog, aria-modal, a title
   that takes focus (or `initialFocusRef`), a focus trap, and Esc / backdrop click / ✕ to close.
   While `busy`, closing is ignored.
   Rendered into document.body: every Settings card is a CSS container (Zones.tsx), and a container
   traps `position: fixed`, so a dialog left inside a card was boxed into the card. */

import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]'

export function Modal({
  title,
  onClose,
  busy = false,
  initialFocusRef,
  children,
}: {
  title: string
  onClose: () => void
  busy?: boolean
  initialFocusRef?: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    ;(initialFocusRef?.current ?? titleRef.current)?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    if (!busy) onClose()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      return close()
    }
    if (e.key !== 'Tab') return
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    const active = document.activeElement
    if (!items.length) return e.preventDefault()
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && (active === first || active === titleRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div
      className="fp-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[color-mix(in_srgb,#000_50%,transparent)] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="fp-modal-dialog max-h-[calc(100vh-2rem)] w-full max-w-[520px] overflow-auto rounded-[20px] border border-rule bg-surface p-[18px] shadow-xl sm:p-[22px]"
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id={titleId}
            ref={titleRef}
            tabIndex={-1}
            className="m-0 font-heading text-[1.3125rem] leading-tight font-extrabold outline-none"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={close}
            className="-mt-1 -mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted hover:text-fg disabled:opacity-45"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}
