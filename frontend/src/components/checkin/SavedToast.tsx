import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { EXIT_MS } from '../../lib/motion'
import { GlyphIcon } from './icons'

/** Brief confirmation after a save, announced to screen readers. */
export function SavedToast({ message, onDone }: { message: string | null; onDone: () => void }) {
  const [leavingFor, setLeavingFor] = useState<string | null>(null)
  const leaving = leavingFor === message
  // RM-06: rises in; the last EXIT_MS of the 3.2 s is a fade (CSS, so reduced motion just skips it).
  useEffect(() => {
    if (!message) return
    const fade = setTimeout(() => setLeavingFor(message), 3200 - EXIT_MS)
    const t = setTimeout(onDone, 3200)
    return () => {
      clearTimeout(fade)
      clearTimeout(t)
    }
  }, [message, onDone])
  // In the body, not the page: the page is a size container, which would trap `fixed`.
  return createPortal(
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[80] flex justify-center px-4 md:bottom-7">
      {message && (
        <div className={`${leaving ? 'fp-toast-out' : 'fp-toast-in'} inline-flex max-w-[460px] items-center gap-2 rounded-full bg-fg px-[18px] py-3 font-heading text-[0.9375rem] font-bold text-bg shadow-card`}>
          <GlyphIcon name="tick" size={16} />
          {message}
        </div>
      )}
    </div>,
    document.body,
  )
}
