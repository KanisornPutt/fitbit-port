import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { BackupCard } from '../components/settings/BackupCard'
import { CoachCard } from '../components/settings/CoachCard'
import { ConnectionCard } from '../components/settings/ConnectionCard'
import { HistoryImportCard } from '../components/settings/HistoryImportCard'
import { SyncCard } from '../components/settings/SyncCard'
import { type AuthStatus, type ConnectionState, connectionState } from '../components/settings/settingsLogic'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { useElementWidth } from '../components/sleep/useElementWidth'
import { Card, Masthead, StoryHeadline } from '../components/ui'
import { fetchSyncStatus, triggerSync } from '../lib/api'

type AuthNotice = { ok: boolean; text: string }

const AUTH_ERRORS: Record<string, string> = {
  account_not_linked:
    "Google says this account isn't linked in the Google Health app yet. Open the Google Health mobile app, finish linking, then reconnect.",
  invalid_state: "The sign-in couldn't be verified (it may have started in another tab). Please press Reconnect again.",
  identity_check_failed:
    "You're signed in, but Google Health didn't answer the account check. Try Sync now, or reconnect if it keeps failing.",
}

/** The OAuth callback sends the browser back here with ?connected=1 or
    ?auth_error=<code>. Read it once, then drop it from the address bar. */
function readAuthNotice(): AuthNotice | null {
  const params = new URLSearchParams(window.location.search)
  const error = params.get('auth_error')
  if (error) return { ok: false, text: AUTH_ERRORS[error] ?? 'Reconnecting failed. Please try again.' }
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
  const [gridRef, gridWidth] = useElementWidth<HTMLDivElement>()
  // Matches the grid's @[704px] two-column breakpoint (the page area is the container).
  const twoColumns = gridWidth >= 704
  const queryClient = useQueryClient()
  const auth = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus })
  const [triggering, setTriggering] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [backendStopping, setBackendStopping] = useState(false)
  const [authNotice] = useState(readAuthNotice)
  const syncedAfterReconnect = useRef(false)

  useEffect(() => {
    if (!authNotice) return
    window.history.replaceState(null, '', window.location.pathname)
    if (authNotice.ok && !syncedAfterReconnect.current) {
      syncedAfterReconnect.current = true
      void handleSync()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once for the notice read on mount
  }, [authNotice])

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
          className={`mb-4 flex items-start gap-2 rounded-xl border border-border bg-surface p-4 font-semibold ${authNotice.ok ? 'text-good-text' : 'text-attention-text'}`}
        >
          {authNotice.text}
        </p>
      )}
      {auth.isError && (
        <p className="mb-4 font-semibold text-warn-text">Couldn't reach the backend to check the connection.</p>
      )}

      {/* Two columns from 704 px of page width. History import sits under Backups there,
          so the columns stay even; on phones the order is unchanged (it follows Sync). */}
      <div ref={gridRef} className="grid items-start gap-6 @[704px]:grid-cols-2">
        <div className="grid min-w-0 gap-6">
          <ConnectionCard state={state} loading={auth.isLoading} />
          <Card as="section" aria-label="Appearance">
            <ThemeSwitch />
          </Card>
          <BackupCard />
          {twoColumns && <HistoryImportCard />}
        </div>
        <div className="grid min-w-0 gap-6">
          <SyncCard
            status={syncStatus}
            syncing={triggering || !!syncStatus?.syncing}
            onSync={handleSync}
            message={message}
            backendStopping={backendStopping}
            onBackendStopping={() => setBackendStopping(true)}
          />
          {!twoColumns && <HistoryImportCard />}
          <CoachCard />
        </div>
      </div>
    </div>
  )
}
