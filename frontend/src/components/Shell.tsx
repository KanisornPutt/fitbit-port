/* App shell (reference mockup, "Shell"):
   - >=768px: sticky full-height sidebar with all pages and the connection
     status; a bounded main column (max 1180px, 1320px >=2400).
   - <768px: bottom tab bar (Today, Journal, Coach, Sleep, More) with
     >=44px targets; More opens a sheet with the other pages.
   The theme is changed only in Settings → Appearance. */

import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { fetchSyncStatus } from '../lib/api'
import { usePageScroll } from '../lib/scrollMemory'
import { useTabBarAutoHide } from '../lib/tabBarAutoHide'
import { NAV as PAGES } from '../nav'
import { type AuthStatus, connectionState, expiryCountdown, notifyExpiryIfDue } from './settings/settingsLogic'
import { ChatProvider, useChat } from './coach/ChatProvider'
import { CoachFab, CoachSheet, DockedPanel, useDock } from './coach/CoachPanel'
import { Icon } from './icons'
import { Logo } from './Logo'
import { ServerBanner } from './ServerBanner'

async function fetchAuthStatus() {
  const res = await fetch('/auth/status')
  return res.json() as Promise<AuthStatus>
}

const CONNECTION_COPY = {
  ok: { tone: 'text-good-text', icon: 'check', title: 'Fitbit connected', hint: null },
  expiring: { tone: 'text-warn-text', icon: 'alert', title: 'Sign-in expires soon', hint: 'Reconnect in Settings' },
  expired: { tone: 'text-attention-text', icon: 'alert', title: 'Fitbit sign-in expired', hint: "Data isn't syncing. Reconnect in Settings" },
  disconnected: { tone: 'text-warn-text', icon: 'alert', title: 'Fitbit not connected', hint: 'Connect it in Settings' },
} as const

export function ConnectionStatus() {
  const auth = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus, staleTime: 60_000 })
  const sync = useQuery({ queryKey: ['sync-status'], queryFn: fetchSyncStatus, staleTime: 60_000 })
  const authState = auth.data ? connectionState(auth.data, sync.data) : undefined
  const expiring = authState?.kind === 'expiring'
  // Dashboard open + notification enabled in Settings: at most once per day.
  useEffect(() => {
    if (expiring) notifyExpiryIfDue(authState)
  }, [expiring, authState])
  if (!auth.data) return null
  const state = connectionState(auth.data, sync.data)
  const copy = CONNECTION_COPY[state.kind]
  const title = state.kind === 'expiring' ? expiryCountdown(state) : copy.title
  return (
    <div className="fp-transition rounded-xl border border-border bg-surface p-3 text-sm text-fg-muted">
      <strong className={`flex items-center gap-1.5 font-semibold ${copy.tone}`}>
        <Icon name={copy.icon} size={14} />
        {title}
      </strong>
      {copy.hint && (
        <NavLink to="/settings" className="mt-1 inline-flex min-h-[44px] items-center text-main-text underline underline-offset-2">
          {copy.hint}
        </NavLink>
      )}
    </div>
  )
}

function Sidebar() {
  return (
    <aside
      aria-label="Main"
      className="fp-transition sticky top-0 hidden h-screen flex-col gap-7 overflow-y-auto border-r border-border bg-sidebar px-[18px] py-7 md:flex"
    >
      <div className="flex flex-col items-start gap-2 px-2.5 lg:flex-row lg:items-center lg:gap-2.5">
        <Logo size={36} />
        <div>
          <b className="block whitespace-nowrap font-heading text-[1.375rem] font-extrabold tracking-[-0.02em] text-main-text">FitBit Port</b>
          <span className="block text-sm text-fg-muted">A personal health journal</span>
        </div>
      </div>
      <nav aria-label="Pages">
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {PAGES.map((p) => (
            <li key={p.path}>
              <NavLink
                to={p.path}
                className={({ isActive }) =>
                  `flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 no-underline ${
                    isActive
                      ? 'bg-main-tint font-bold text-main-text shadow-[inset_3px_0_0_var(--main-text)]'
                      : 'font-medium text-fg hover:bg-surface-2 [&_svg]:text-fg-muted'
                  }`
                }
              >
                <Icon name={p.icon} size={20} />
                {p.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto grid gap-4">
        <ConnectionStatus />
      </div>
    </aside>
  )
}

const TAB_CLASS =
  'flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl text-[0.8125rem] font-semibold no-underline'

function TabBar() {
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()
  const tabs = PAGES.filter((p) => p.tab)
  const rest = PAGES.filter((p) => !p.tab)
  const moreActive = rest.some((p) => location.pathname.startsWith(p.path))
  const sheetRef = useRef<HTMLDivElement>(null)
  // A new page, and on Coach a new or different chat, always brings the bar back.
  const { conversationId } = useChat()
  const onCoach = location.pathname.startsWith('/coach')
  const hidden = useTabBarAutoHide(!moreOpen, onCoach ? `${location.pathname}#${conversationId ?? 'new'}` : location.pathname)

  // The sheet closes on Escape, on the backdrop, and when any link is followed.
  useEffect(() => {
    if (!moreOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMoreOpen(false)
    window.addEventListener('keydown', onKey)
    sheetRef.current?.querySelector('a')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])

  return (
    <div className="md:hidden">
      {moreOpen && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            className="fixed inset-0 z-40 bg-[color-mix(in_srgb,var(--shadow-c)_35%,transparent)]"
            onClick={() => setMoreOpen(false)}
          />
          <div
            ref={sheetRef}
            id="more-sheet"
            role="dialog"
            aria-label="More pages"
            className="fixed inset-x-2 bottom-[calc(76px+env(safe-area-inset-bottom))] z-50 rounded-2xl border border-border bg-surface p-2 shadow-card"
          >
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {rest.map((p) => (
                <li key={p.path}>
                  <NavLink
                    to={p.path}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      `flex min-h-12 items-center gap-3 rounded-xl px-3 no-underline ${
                        isActive ? 'bg-main-tint font-bold text-main-text' : 'font-medium text-fg'
                      }`
                    }
                  >
                    <Icon name={p.icon} size={22} />
                    {p.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <nav
        aria-label="Main"
        data-hidden={hidden || undefined}
        className="fp-transition fp-tabbar fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-rule bg-sidebar px-1 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] shadow-[0_-6px_20px_-12px_color-mix(in_srgb,var(--shadow-c)_30%,transparent)]"
      >
        {tabs.map((p) => (
          <NavLink
            key={p.path}
            to={p.path}
            onClick={() => setMoreOpen(false)}
            className={({ isActive }) =>
              `${TAB_CLASS} ${isActive && !moreOpen ? 'bg-main-tint text-main-text' : 'text-fg-muted'}`
            }
          >
            <Icon name={p.icon} size={22} />
            {p.label}
          </NavLink>
        ))}
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-controls="more-sheet"
          aria-current={moreActive ? 'page' : undefined}
          onClick={() => setMoreOpen((o) => !o)}
          className={`${TAB_CLASS} border-0 ${moreActive || moreOpen ? 'bg-main-tint text-main-text' : 'bg-transparent text-fg-muted'}`}
        >
          <Icon name={moreOpen ? 'close' : 'more'} size={22} />
          More
        </button>
      </nav>
    </div>
  )
}

function ShellFrame() {
  const location = useLocation()
  const page = PAGES.find((p) => location.pathname.startsWith(p.path))
  const dock = useDock()
  const fullBleed = useLocation().pathname.startsWith('/coach')

  useEffect(() => {
    document.title = page ? `${page.label} · FitBit Port` : 'FitBit Port'
  }, [page])
  usePageScroll(page)

  return (
    <div
      className="min-h-dvh md:grid md:grid-cols-[200px_minmax(0,1fr)] lg:grid-cols-[232px_minmax(0,1fr)]"
      style={dock.docked ? { gridTemplateColumns: `232px minmax(0,1fr) ${dock.width}px` } : undefined}
    >
      <Sidebar />
      <main
        className={
          fullBleed
            ? 'min-w-0 pb-[var(--tabbar-h)] md:pb-0' // the Coach page fills the area itself (only the phone tab bar is reserved)
            : 'min-w-0 px-4 pt-5 pb-28 md:px-7 md:pt-8 md:pb-[72px] lg:px-12 lg:pt-10'
        }
      >
        {/* The page's own width, not the window's, decides its columns (container queries). */}
        <div className={fullBleed ? '@container h-full' : '@container mx-auto max-w-[1180px] min-[2400px]:max-w-[1320px]'}>
          <Outlet />
        </div>
      </main>
      {dock.docked && <DockedPanel />}
      <TabBar />
      <ServerBanner />
      <CoachSheet />
      <CoachFab />
    </div>
  )
}

export function Shell() {
  return (
    <ChatProvider>
      <ShellFrame />
    </ChatProvider>
  )
}
