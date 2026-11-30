import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ConnectionCard } from '../components/settings/ConnectionCard'
import { SyncCard } from '../components/settings/SyncCard'
import { type AuthStatus, type ConnectionState, connectionState } from '../components/settings/settingsLogic'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { Card, Masthead, StoryHeadline } from '../components/ui'
import { fetchSyncStatus, triggerSync } from '../lib/api'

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
            Your Google sign-in <em>expires within a day</em>.
          </>
        ),
        lede: 'Reconnect now to keep syncing without a gap.',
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
        lede: 'Sync status and appearance live here.',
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

  const { data: syncStatus } = useQuery({
    queryKey: ['sync-status'],
    queryFn: fetchSyncStatus,
    // Poll quickly while a sync is in flight (ours or the 30-min scheduled
    // one), otherwise there's no need to hammer the endpoint.
    refetchInterval: (query) => (query.state.data?.syncing ? 2000 : 30000),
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
      {auth.isError && (
        <p className="mb-4 font-semibold text-warn-text">Couldn't reach the backend to check the connection.</p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="grid min-w-0 gap-6">
          <ConnectionCard state={state} loading={auth.isLoading} />
          <Card as="section" aria-label="Appearance">
            <ThemeSwitch />
          </Card>
        </div>
        <SyncCard status={syncStatus} syncing={triggering || !!syncStatus?.syncing} onSync={handleSync} message={message} />
      </div>
    </div>
  )
}
