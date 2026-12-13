import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { BackupCard } from '../components/settings/BackupCard'
import { CoachCard } from '../components/settings/CoachCard'
import { ConnectionCard } from '../components/settings/ConnectionCard'
import { HealthProfileCard } from '../components/settings/HealthProfileCard'
import { HistoryCard } from '../components/settings/HistoryCard'
import { LogsCard } from '../components/settings/LogsCard'
import { SyncCard } from '../components/settings/SyncCard'
import { WipeCard } from '../components/settings/WipeCard'
import { CARD_CONTAINER } from '../components/settings/Zones'
import { type AuthStatus, type ConnectionState, connectionState } from '../components/settings/settingsLogic'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { Card, Masthead, StoryHeadline } from '../components/ui'
import { fetchSyncStatus, triggerSync } from '../lib/api'

/** The cards in page order (the phone order, at every width). The ids are on the cards. */
export const SETTINGS_SECTIONS = [
  { id: 'sec-health', label: 'Health profile' },
  { id: 'sec-connection', label: 'Connection' },
  { id: 'sec-appearance', label: 'Appearance' },
  { id: 'sec-coach', label: 'Coach' },
  { id: 'sec-sync', label: 'Sync' },
  { id: 'sec-history', label: 'History' },
  { id: 'sec-backups', label: 'Backups' },
  { id: 'sec-logs', label: 'Logs' },
  { id: 'sec-wipe', label: 'Wipe data' },
] as const

/** Sticky list of the cards beside the column (wide pages only). The link for the card in view is highlighted. */
function SectionList() {
  const [current, setCurrent] = useState<string>(SETTINGS_SECTIONS[0].id)
  // While a click's smooth scroll runs, the cards it passes must not take the highlight (they used to,
  // and the last cards, which can't reach the top of the screen, then never got it back).
  const clickScroll = useRef(false)
  const clickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const first = SETTINGS_SECTIONS[0].id
    const last = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id
    // The ends of the page win over the band: at the bottom the last card is the one in view, even though it
    // can't scroll up to the band, and at the top the first one (no card reaches the band there).
    const atTop = () => window.scrollY <= 2
    const atBottom = () => !atTop() && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
    const onScroll = () => {
      if (clickScroll.current) return
      if (atBottom()) setCurrent(last)
      else if (atTop()) setCurrent(first)
    }
    const onScrollEnd = () => {
      clickScroll.current = false
      clearTimeout(clickTimer.current)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('scrollend', onScrollEnd)
    // jsdom (and very old browsers) have no IntersectionObserver: the list then only follows clicks.
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (clickScroll.current) return
              if (atBottom()) return setCurrent(last)
              if (atTop()) return setCurrent(first)
              for (const e of entries) if (e.isIntersecting) setCurrent(e.target.id)
            },
            { rootMargin: '-10% 0px -70% 0px' },
          )
    for (const { id } of SETTINGS_SECTIONS) {
      const el = document.getElementById(id)
      if (el) io?.observe(el)
    }
    return () => {
      io?.disconnect()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('scrollend', onScrollEnd)
      clearTimeout(clickTimer.current)
    }
  }, [])

  return (
    <nav aria-label="Settings sections" className="sticky top-6 hidden self-start @[940px]:block">
      <div className="px-3 pb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">On this page</div>
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {SETTINGS_SECTIONS.map((sec) => {
          const on = sec.id === current
          return (
            <li key={sec.id}>
              <a
                href={`#${sec.id}`}
                aria-current={on ? 'true' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  // The clicked card keeps the highlight until the scroll ends (`scrollend`, or 1.2 s for
                  // browsers without it and for clicks that don't scroll at all).
                  clickScroll.current = true
                  clearTimeout(clickTimer.current)
                  clickTimer.current = setTimeout(() => (clickScroll.current = false), 1200)
                  document.getElementById(sec.id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
                  setCurrent(sec.id)
                }}
                className={`flex min-h-11 items-center rounded-xl px-3 py-2 no-underline ${
                  on ? 'bg-main-tint font-bold text-main-text shadow-[inset_3px_0_0_var(--main-text)]' : 'font-medium text-fg hover:bg-surface-2'
                }`}
              >
                {sec.label}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Appearance: ThemeSwitch is shared, so its label / switch / description are placed in two zones from here. */
const APPEARANCE_ZONES =
  '@[640px]:[&>div]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @[640px]:[&>div]:gap-x-10 @[640px]:[&>div]:gap-y-3 ' +
  '@[640px]:[&>div>:nth-child(1)]:col-start-1 @[640px]:[&>div>:nth-child(1)]:row-start-1 ' +
  '@[640px]:[&>div>:nth-child(2)]:col-start-2 @[640px]:[&>div>:nth-child(2)]:row-start-1 @[640px]:[&>div>:nth-child(2)]:max-w-[340px] ' +
  '@[640px]:[&>div>:nth-child(3)]:col-start-2 @[640px]:[&>div>:nth-child(3)]:row-start-2 ' +
  '@[640px]:[&>div>:nth-child(4)]:col-start-2 @[640px]:[&>div>:nth-child(4)]:row-start-3 @[640px]:[&>div>:nth-child(4)]:max-w-[340px]'

type AuthNotice = { ok: boolean; text: string; wipeHint?: boolean }

const AUTH_ERRORS: Record<string, string> = {
  account_not_linked:
    "Google says this account isn't linked in the Google Health app yet. Open the Google Health mobile app, finish linking, then reconnect.",
  invalid_state: "The sign-in couldn't be verified (it may have started in another tab). Please press Reconnect again.",
  identity_check_failed:
    "You're signed in, but Google Health didn't answer the account check. Try Sync now, or reconnect if it keeps failing.",
  different_account:
    "That's a different Google account from the one this data belongs to. FitBit Port keeps one account's data. To switch, wipe the data first (a backup is made), then connect the new account.",
}

/** The OAuth callback sends the browser back here with ?connected=1 or
    ?auth_error=<code>. Read it once, then drop it from the address bar. */
function readAuthNotice(): AuthNotice | null {
  const params = new URLSearchParams(window.location.search)
  const error = params.get('auth_error')
  if (error) {
    return { ok: false, text: AUTH_ERRORS[error] ?? 'Reconnecting failed. Please try again.', wipeHint: error === 'different_account' }
  }
  if (params.get('connected') === '1') return { ok: true, text: 'Reconnected to Google Health. Syncing your latest data now.' }
  return null
}

async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/auth/status')
  if (!res.ok) throw new Error('failed to load auth status')
  return res.json()
}

function story(state: ConnectionState | undefined) {
  switch (state?.kind) {
    case 'expired':
      return {
        headline: (
          <>
            Syncing has <em>paused</em>: Google needs you to sign in again.
          </>
        ),
        lede: 'Reconnect below and the next sync picks up where it left off.',
      }
    case 'expiring':
      return {
        headline: (
          <>
            Your Google sign-in <em>is nearing its end</em>.
          </>
        ),
        lede: 'Reconnect any time to keep syncing without a gap.',
      }
    case 'disconnected':
      return {
        headline: (
          <>
            Connect Google Health <em>to get started</em>.
          </>
        ),
        lede: 'Once connected, your Fitbit data syncs here every 30 minutes.',
      }
    case 'ok':
      return {
        headline: (
          <>
            Everything is <em>connected</em>.
          </>
        ),
        lede: 'Connection, sync, backups and appearance live here.',
      }
    default:
      return null
  }
}

export function Settings() {
  const queryClient = useQueryClient()
  const auth = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus })
  const [triggering, setTriggering] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [backendStopping, setBackendStopping] = useState(false)
  const [authNotice] = useState(readAuthNotice)
  const syncedAfterReconnect = useRef(false)
  const [wipeHighlighted, setWipeHighlighted] = useState(false)

  function goToWipe() {
    document.getElementById('sec-wipe')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
    setWipeHighlighted(true)
    window.setTimeout(() => setWipeHighlighted(false), 3000)
  }

  useEffect(() => {
    if (!authNotice) return
    window.history.replaceState(null, '', window.location.pathname)
    if (authNotice.ok && !syncedAfterReconnect.current) {
      syncedAfterReconnect.current = true
      void handleSync()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once for the notice read on mount
  }, [authNotice])

  useEffect(() => {
    // Arriving from "set your birth date" on the Sleep page: /settings#sec-health.
    const id = window.location.hash.slice(1)
    if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
  }, [])

  const { data: syncStatus } = useQuery({
    queryKey: ['sync-status'],
    queryFn: fetchSyncStatus,
    // Poll quickly while a sync is in flight (ours or the 30-min scheduled
    // one), otherwise there's no need to hammer the endpoint.
    refetchInterval: (query) => (backendStopping ? false : query.state.data?.syncing ? 2000 : 30000),
  })

  async function handleSync() {
    setMessage(null)
    setTriggering(true)
    try {
      const result = await triggerSync()
      if (result.status === 'already_syncing') setMessage('A sync is already running. This updates when it finishes.')
    } catch {
      setMessage("Couldn't reach the backend to start a sync.")
    } finally {
      setTriggering(false)
      await queryClient.invalidateQueries({ queryKey: ['sync-status'] })
      await queryClient.invalidateQueries({ queryKey: ['auth-status'] })
    }
  }

  const state = auth.data ? connectionState(auth.data, syncStatus) : undefined
  const s = story(state)

  return (
    <div>
      <Masthead kicker="Field notes · Settings" title="Settings" />
      {s ? <StoryHeadline headline={s.headline} lede={s.lede} /> : <div className="pt-6" />}
      {authNotice && (
        <p
          role="status"
          className={`mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-4 font-semibold ${authNotice.ok ? 'text-good-text' : 'text-attention-text'}`}
        >
          <span className="min-w-0 flex-1">{authNotice.text}</span>
          {authNotice.wipeHint && (
            <button
              type="button"
              onClick={goToWipe}
              className="min-h-11 shrink-0 rounded-full border-[1.5px] border-attention px-[18px] font-semibold text-attention-text hover:bg-attention-bg"
            >
              Go to Wipe data
            </button>
          )}
        </p>
      )}
      {auth.isError && (
        <p className="mb-4 font-semibold text-warn-text">Couldn't reach the backend to check the connection.</p>
      )}

      {/* One column at every width, in the phone order. Where the page is wide, a sticky list of the
          cards sits beside it. Inside each card the label and controls split into two zones (Zones.tsx). */}
      <div className="@container mx-auto max-w-[1280px]">
        <div className="grid items-start gap-x-9 @[940px]:grid-cols-[190px_minmax(0,1fr)]">
          <SectionList />
          <div id="settings-cards" className="mx-auto grid w-full min-w-0 max-w-[1040px] gap-6 @[940px]:mx-0">
            <HealthProfileCard />
            <ConnectionCard state={state} loading={auth.isLoading} accountKnown={!!auth.data?.account_known} />
            <Card as="section" id="sec-appearance" aria-label="Appearance" className={`${CARD_CONTAINER} ${APPEARANCE_ZONES}`}>
              <ThemeSwitch />
            </Card>
            <CoachCard />
            <SyncCard
              status={syncStatus}
              syncing={triggering || !!syncStatus?.syncing}
              onSync={handleSync}
              message={message}
              backendStopping={backendStopping}
              onBackendStopping={() => setBackendStopping(true)}
            />
            <HistoryCard onGoToWipe={goToWipe} />
            <BackupCard onGoToWipe={goToWipe} />
            <LogsCard />
            <WipeCard highlighted={wipeHighlighted} />
          </div>
        </div>
      </div>
    </div>
  )
}
