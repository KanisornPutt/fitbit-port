/* The coach panel (R4-12). Three shapes, one conversation (ChatProvider):
   - >= 1100 px: docked on the right of every page except /coach, resizable, collapsible to a rail;
   - 768-1099 px: a sheet from the right, opened from a floating "Ask coach" button or "Ask about this";
   - < 768 px: a full-screen sheet (the Coach tab itself goes to the /coach page). */

import { type KeyboardEvent as ReactKey, type PointerEvent as ReactPointer, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { EASE_IN, EXIT_MS, useReducedMotion } from '../../lib/motion'
import { useScrollLock, useVisualViewport } from '../../lib/scrollLock'
import { clampPanelWidth, DOCK_FROM, maxPanelWidth, PANEL_MIN } from '../../lib/panelPrefs'
import { Icon, type IconName } from '../icons'
import { useChat } from './ChatProvider'
import { ChatMessages } from './ChatMessages'
import { Composer } from './Composer'
import { HistoryList } from './HistoryList'

const RAIL_WIDTH = 56

export function useWindowWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth))
  useEffect(() => {
    const on = () => setW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return w
}

export function IconButton({
  icon,
  label,
  onClick,
  pressed,
  expanded,
}: {
  icon: IconName
  label: string
  onClick: () => void
  pressed?: boolean
  expanded?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      className={`grid size-11 shrink-0 place-items-center rounded-[10px] text-fg-muted hover:bg-surface-2 hover:text-fg ${pressed ? 'bg-surface-2 text-fg' : ''}`}
    >
      <Icon name={icon} size={20} />
    </button>
  )
}

/** Header + conversation + composer + the history overlay. */
function ChatBody({ shape, onClose }: { shape: 'dock' | 'sheet'; onClose: () => void }) {
  const { newChat, openConversation, closeSheet } = useChat()
  const navigate = useNavigate()
  const [history, setHistory] = useState(false)
  const [q, setQ] = useState('')

  const fullPage = () => {
    closeSheet()
    navigate('/coach')
  }
  const open = (id: string) => {
    setHistory(false)
    void openConversation(id)
  }

  return (
    <section aria-label="Coach chat" className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <header className="flex items-center gap-1 border-b border-border py-2 pr-2 pl-3.5">
        <Icon name="chat" size={20} className="text-main-text" />
        <h2 className="m-0 flex-1 font-heading text-[1.0625rem] font-bold">Coach</h2>
        <IconButton icon="history" label="Chat history" pressed={history} onClick={() => setHistory((h) => !h)} />
        <IconButton
          icon="plus"
          label="New chat"
          onClick={() => {
            newChat()
            setHistory(false)
          }}
        />
        <IconButton icon="expand" label="Open full page" onClick={fullPage} />
        <IconButton icon={shape === 'dock' ? 'sidepanel' : 'close'} label={shape === 'dock' ? 'Collapse panel' : 'Close coach'} onClick={onClose} />
      </header>
      <ChatMessages />
      <Composer autoFocus={shape === 'sheet'} />
      {history && (
        <div
          role="region"
          aria-label="Chat history"
          className="absolute inset-0 z-10 flex flex-col bg-surface"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setHistory(false)
            }
          }}
        >
          <div className="flex items-center gap-1 border-b border-border py-2 pr-2 pl-3.5">
            <h3 className="m-0 flex-1 font-heading text-[1.0625rem] font-bold">Chat history</h3>
            <IconButton icon="close" label="Close history" onClick={() => setHistory(false)} />
          </div>
          <HistoryList q={q} onQChange={setQ} onOpen={open} autoFocusSearch />
        </div>
      )}
    </section>
  )
}

/** The drag / keyboard handle on the panel's left edge. */
function ResizeHandle({ width, max, onChange }: { width: number; max: number; onChange: (w: number) => void }) {
  const [drag, setDrag] = useState(false)
  const onPointerDown = (e: ReactPointer<HTMLDivElement>) => {
    e.preventDefault()
    setDrag(true)
    const right = document.documentElement.clientWidth || window.innerWidth
    const move = (ev: PointerEvent) => onChange(right - ev.clientX)
    const up = () => {
      setDrag(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const onKeyDown = (e: ReactKey<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    // The panel is on the right, so moving the edge left makes it wider.
    const next: Record<string, number> = {
      ArrowLeft: width + step,
      ArrowRight: width - step,
      Home: PANEL_MIN,
      End: max,
    }
    if (e.key in next) {
      e.preventDefault()
      onChange(next[e.key])
    }
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize coach panel"
      aria-valuenow={width}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      title="Drag to resize"
      className="group absolute inset-y-0 -left-[7px] z-20 flex w-[14px] cursor-col-resize touch-none items-center justify-center"
    >
      <span
        aria-hidden="true"
        className={`h-10 w-[3px] rounded-full ${drag ? 'bg-main' : 'bg-border group-hover:bg-main group-focus-visible:bg-main'}`}
      />
    </div>
  )
}

/** Width of the docked panel column in px (0 when none is shown), for the Shell's grid. */
export function useDock(): { docked: boolean; width: number } {
  const w = useWindowWidth()
  const { pathname } = useLocation()
  const { collapsed, panelWidth } = useChat()
  const docked = w >= DOCK_FROM && !pathname.startsWith('/coach')
  return { docked, width: !docked ? 0 : collapsed ? RAIL_WIDTH : clampPanelWidth(panelWidth, w) }
}

export function DockedPanel() {
  const w = useWindowWidth()
  const { collapsed, setCollapsed, panelWidth, setPanelWidth } = useChat()
  const width = clampPanelWidth(panelWidth, w)
  const change = (next: number) => setPanelWidth(clampPanelWidth(next, window.innerWidth))
  if (collapsed)
    return (
      <aside aria-label="Coach" className="sticky top-0 flex h-screen flex-col items-center gap-2 border-l border-border bg-surface py-3" style={{ width: RAIL_WIDTH }}>
        <IconButton icon="chat" label="Open coach" onClick={() => setCollapsed(false)} />
      </aside>
    )
  return (
    <aside aria-label="Coach" className="sticky top-0 flex h-screen border-l border-border bg-surface" style={{ width }}>
      <ResizeHandle width={width} max={maxPanelWidth(w)} onChange={change} />
      <ChatBody shape="dock" onClose={() => setCollapsed(true)} />
    </aside>
  )
}

/** The sheet (< 1100 px): a drawer from the right from 768 px, full screen below. */
export function CoachSheet() {
  const { sheetOpen, closeSheet } = useChat()
  const w = useWindowWidth()
  const ref = useRef<HTMLDivElement>(null)
  const active = sheetOpen && w < DOCK_FROM
  const reduced = useReducedMotion()
  const scrim = useRef<HTMLButtonElement>(null)
  // The page behind the sheet must not scroll or drag the sheet with it (phones).
  useScrollLock(active)
  // Phone: fit the sheet to what is visible above the keyboard, so the page never shows below it.
  const phone = w < 768
  const vv = useVisualViewport(active && phone)
  const fit = phone && vv ? { top: vv.top, height: vv.height, bottom: 'auto' } : undefined

  // RM-04: closing keeps the sheet mounted for EXIT_MS (ease-in). Focus and Escape act at once.
  const [wasActive, setWasActive] = useState(false)
  const [leaving, setLeaving] = useState(false)
  if (wasActive !== active) {
    setWasActive(active)
    setLeaving(!active && !reduced && typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function')
  }
  useEffect(() => {
    if (!leaving) return
    const wide = window.innerWidth >= 768
    const opts: KeyframeAnimationOptions = { duration: EXIT_MS, easing: EASE_IN, fill: 'forwards' }
    const anims = [
      ref.current?.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: wide ? 'translateX(48px)' : 'translateY(40px)' }], opts),
      scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], opts),
    ].filter((a): a is Animation => !!a)
    const done = setTimeout(() => setLeaving(false), EXIT_MS)
    return () => {
      clearTimeout(done)
      anims.forEach((a) => a.cancel())
    }
  }, [leaving])

  // Widening the window past the dock breakpoint hands the conversation to the docked panel.
  useEffect(() => {
    if (sheetOpen && w >= DOCK_FROM) closeSheet()
  }, [sheetOpen, w, closeSheet])

  useEffect(() => {
    if (!active) return
    const opener = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSheet()
      if (e.key === 'Tab' && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>('button, [href], input, textarea, [tabindex]:not([tabindex="-1"])')].filter(
          (el) => !(el as HTMLButtonElement).disabled,
        )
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
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [active, closeSheet])

  if (!active && !leaving) return null
  return (
    <>
      <button
        ref={scrim}
        type="button"
        aria-label="Close coach"
        tabIndex={-1}
        className="fp-scrim fixed inset-0 z-[70] hidden bg-[color-mix(in_srgb,var(--shadow-c)_35%,transparent)] md:block"
        style={leaving ? { pointerEvents: 'none' } : undefined}
        onClick={closeSheet}
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Coach"
        style={{ ...fit, ...(leaving ? { pointerEvents: 'none' } : {}) }}
        className="fp-sheet fixed inset-0 z-[71] flex overscroll-none bg-surface md:inset-y-0 md:right-0 md:left-auto md:w-[min(440px,100%)] md:border-l md:border-border md:shadow-card"
      >
        <ChatBody shape="sheet" onClose={closeSheet} />
      </div>
    </>
  )
}

/** The floating entry between 768 and 1099 px, where the coach is a sheet and no panel is docked. */
export function CoachFab() {
  const w = useWindowWidth()
  const { pathname } = useLocation()
  const { sheetOpen, openPanel } = useChat()
  if (w >= DOCK_FROM || w < 768 || sheetOpen || pathname.startsWith('/coach')) return null
  return (
    <button
      type="button"
      onClick={openPanel}
      className="fixed right-5 bottom-5 z-40 inline-flex min-h-12 items-center gap-2 rounded-full bg-main-text px-5 font-heading font-bold text-on-main shadow-card"
    >
      <Icon name="chat" size={20} />
      Ask coach
    </button>
  )
}
