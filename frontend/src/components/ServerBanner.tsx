/* "Can't reach FitBit Port. Retrying…" (release 0.14, D-A1). An overlay at the top: fixed, so
   it never pushes the page (no layout shift), above the page and the tab bar (z-40) but below
   modals (z-50). Fades in with the shared fade token; reduced motion removes the animation. */

import { useEffect, useState } from 'react'
import { probe, useUnreachable, watch } from '../lib/reachability'

export function ServerBanner() {
  const unreachable = useUnreachable()
  const [retrying, setRetrying] = useState(false)
  useEffect(() => watch(), [])
  if (!unreachable) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[45] flex justify-center px-3 pt-[calc(8px+env(safe-area-inset-top))]">
      <div
        role="status"
        aria-live="polite"
        className="fp-fade pointer-events-auto flex w-full max-w-[560px] items-center justify-between gap-3 rounded-2xl border border-border bg-warn-bg py-1.5 pr-1.5 pl-4 text-sm font-semibold text-warn-text shadow-card"
      >
        <span>Can't reach FitBit Port. Retrying…</span>
        <button
          type="button"
          disabled={retrying}
          onClick={() => {
            setRetrying(true)
            void probe().finally(() => setRetrying(false))
          }}
          className="min-h-11 min-w-11 shrink-0 rounded-full border-[1.5px] border-warn px-4 font-semibold text-warn-text hover:bg-surface disabled:opacity-60"
        >
          Retry
        </button>
      </div>
    </div>
  )
}
