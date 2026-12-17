/* The "coach is writing" pieces (backlog 25): typing dots (shared with the chat), a breathing
   skeleton where the text will land, and the elapsed-time helpers for the weekly review.
   Only opacity and transform animate; index.css (fp-dots, fp-breathe) turns it all off for
   reduced motion. */

import { useEffect, useState } from 'react'

export function TypingDots({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`fp-dots flex shrink-0 gap-[3px] ${className}`}>
      <span className="size-1.5 rounded-full bg-main" />
      <span className="size-1.5 rounded-full bg-main" />
      <span className="size-1.5 rounded-full bg-main" />
    </span>
  )
}

const WIDTHS = ['100%', '96%', '92%', '60%']

/** Four note-sized lines, the last one short. */
export function WritingSkeleton() {
  return (
    <div aria-hidden="true" data-testid="writing-skeleton" className="grid gap-2.5 py-1">
      {WIDTHS.map((w) => (
        <div key={w} className="fp-breathe h-3 rounded-full bg-track" style={{ width: w }} />
      ))}
    </div>
  )
}

/** "0:42", "12:05": minutes and zero-padded seconds. */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "usually 1–2 min" with no history, "usually under a minute", else "usually about N min". */
export function usualLabel(usual: number | null | undefined): string {
  if (usual == null) return 'usually 1–2 min'
  if (usual < 45) return 'usually under a minute'
  return `usually about ${Math.max(1, Math.round(usual / 60))} min`
}

/** Past twice the usual length (or 4 min with no history). */
export function takingLonger(elapsed: number, usual: number | null | undefined): boolean {
  return usual == null ? elapsed > 240 : elapsed > 2 * usual
}

/** Share of the bar: elapsed against the usual length (90 s by default), held at 95%. */
export function progressFraction(elapsed: number, usual: number | null | undefined): number {
  return Math.max(0, Math.min(elapsed / (usual ?? 90), 0.95))
}

/** Seconds since an ISO time, ticking every second; null without a start time. */
export function useElapsedSeconds(since: string | null | undefined): number | null {
  const start = since ? new Date(since).getTime() : NaN
  const valid = !Number.isNaN(start)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!valid) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [valid, start])
  return valid ? Math.max(0, (now - start) / 1000) : null
}
