import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { GlyphIcon } from './icons'

/** Brief confirmation after a save, announced to screen readers. */
export function SavedToast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return
    const t = setTimeout(onDone, 3200)
    return () => clearTimeout(t)
  }, [message, onDone])
  // In the body, not the page: the page is a size container, which would trap `fixed`.
  return createPortal(
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[80] flex justify-center px-4 md:bottom-7">
      {message && (
        <div className="inline-flex max-w-[460px] items-center gap-2 rounded-full bg-fg px-[18px] py-3 font-heading text-[0.9375rem] font-bold text-bg shadow-card">
          <GlyphIcon name="tick" size={16} />
          {message}
        </div>
      )}
    </div>,
    document.body,
  )
}
