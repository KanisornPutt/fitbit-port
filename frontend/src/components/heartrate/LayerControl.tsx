/* D-H3: which context the heart-rate chart draws. Full width: chips under the overview
   (aria-pressed toggles). Phone (card under 560px): a "Layers · N" button that opens a
   bottom sheet with a switch per kind. The choice lives in localStorage (hrModel). */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LAYER_DEFS, type LayerKey, type Layers } from './hrModel'

type Def = (typeof LAYER_DEFS)[number]

function Swatch({ d, className = '' }: { d: Def; className?: string }) {
  return (
    <i
      aria-hidden="true"
      className={`inline-block h-3.5 w-3.5 shrink-0 rounded-[4px] border-[1.5px] ${className}`}
      style={{ background: d.bg, borderColor: d.color, borderStyle: d.dashed ? 'dashed' : 'solid' }}
    />
  )
}

export function LayerChips({ layers, onToggle }: { layers: Layers; onToggle: (k: LayerKey) => void }) {
  return (
    <div role="group" aria-label="Show on chart" className="mt-3 flex flex-wrap gap-2" data-testid="layer-chips">
      {LAYER_DEFS.map((d) => {
        const on = layers[d.key]
        return (
          <button
            key={d.key}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(d.key)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm whitespace-nowrap ${on ? 'font-semibold text-fg' : 'border-border text-fg-muted'}`}
            style={on ? { background: d.bg === 'transparent' ? 'var(--surface)' : d.bg, borderColor: d.color } : undefined}
          >
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px]"
              style={{ borderColor: d.color, background: on ? d.color : 'transparent', borderStyle: d.dashed ? 'dashed' : 'solid' }}
            />
            {d.label}
          </button>
        )
      })}
    </div>
  )
}

export function LayersButton({ layers, onToggle }: { layers: Layers; onToggle: (k: LayerKey) => void }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const on = LAYER_DEFS.filter((d) => layers[d.key])
  const close = () => {
    setOpen(false)
    btn.current?.focus()
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2"
      >
        <span aria-hidden="true" className="inline-flex gap-0.5">
          {on.map((d) => (
            <i key={d.key} className="h-3.5 w-1.5 rounded-sm" style={{ background: d.color }} />
          ))}
        </span>
        Layers · {on.length}
      </button>
      {open && <LayersSheet layers={layers} onToggle={onToggle} onClose={close} />}
    </>
  )
}

function LayersSheet({ layers, onToggle, onClose }: { layers: Layers; onToggle: (k: LayerKey) => void; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    done.current?.focus()
  }, [])
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab') {
      // Keep Tab inside the sheet.
      const items = Array.from(sheet.current?.querySelectorAll<HTMLElement>('button') ?? [])
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  return createPortal(
    <div className="fixed inset-0 z-50" onKeyDown={onKey}>
      <div className="absolute inset-0 bg-black/35" onClick={onClose} aria-hidden="true" />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Show on chart"
        className="absolute right-0 bottom-0 left-0 rounded-t-[18px] bg-surface px-2.5 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(0,0,0,0.2)]"
      >
        <div aria-hidden="true" className="mx-auto mt-1 mb-2 h-1 w-10 rounded-sm bg-border" />
        <h3 className="mx-2.5 mt-1 mb-1 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">Show on chart</h3>
        {LAYER_DEFS.map((d) => {
          const checked = layers[d.key]
          return (
            <button
              key={d.key}
              type="button"
              role="switch"
              aria-checked={checked}
              onClick={() => onToggle(d.key)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[0.9375rem] hover:bg-surface-2"
            >
              <Swatch d={d} />
              <span className="flex-1">{d.label}</span>
              <span aria-hidden="true" className={`relative h-[22px] w-9 shrink-0 rounded-full ${checked ? 'bg-main' : 'bg-track'}`}>
                <span className={`absolute top-[3px] h-4 w-4 rounded-full bg-white shadow ${checked ? 'left-[17px]' : 'left-[3px]'}`} />
              </span>
            </button>
          )
        })}
        <button
          ref={done}
          type="button"
          onClick={onClose}
          className="mt-2 min-h-11 w-full rounded-full bg-fg font-heading font-bold text-bg"
        >
          Done
        </button>
      </div>
    </div>,
    document.body,
  )
}
