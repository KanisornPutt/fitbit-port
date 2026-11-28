import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Card, SectionLabel } from '../components/ui'
import { fetchSyncStatus, triggerSync } from '../lib/api'

async function fetchAuthStatus() {
  const res = await fetch('/auth/status')
  return res.json() as Promise<{
    connected: boolean
    expired?: boolean
    age_days?: number
    reconnect_recommended?: boolean
  }>
}

export function Settings() {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus })
  const [triggering, setTriggering] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: syncStatus } = useQuery({
    queryKey: ['sync-status'],
    queryFn: fetchSyncStatus,
    // Poll quickly while a sync is in flight (ours or the 30-min scheduled
    // one), otherwise there's no need to hammer the endpoint.
    refetchInterval: (query) => (query.state.data?.syncing ? 2000 : 30000),
  })

  async function handleForceSync() {
    setError(null)
    setTriggering(true)
    try {
      const result = await triggerSync()
      if (result.status === 'already_syncing') {
        setError('A sync is already in progress — try again once it finishes.')
      }
      await queryClient.invalidateQueries({ queryKey: ['sync-status'] })
    } catch {
      setError('Could not reach the backend to trigger a sync.')
    } finally {
      setTriggering(false)
    }
  }

  const isSyncing = triggering || syncStatus?.syncing

  return (
    <div className="space-y-6 p-8">
      <Card>
        <SectionLabel>Connection</SectionLabel>
        {isLoading && <p className="text-sm text-text-muted">Checking connection...</p>}
        {data && !data.connected && (
          <a href="/auth/login" className="text-sm text-accent underline">
            Connect Google Health
          </a>
        )}
        {data?.connected && (
          <div className="text-sm text-text-secondary">
            <p>Connected ({data.age_days} days ago)</p>
            {data.reconnect_recommended && (
              <a href="/auth/login" className="text-status-amber underline">
                Token expiring soon — reconnect
              </a>
            )}
          </div>
        )}
      </Card>

      <Card>
        <SectionLabel>Sync</SectionLabel>
        <button
          type="button"
          onClick={handleForceSync}
          disabled={isSyncing}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-bg-page disabled:opacity-50"
        >
          {isSyncing ? 'Syncing…' : 'Force sync now'}
        </button>

        {error && <p className="mt-2 text-sm text-status-red">{error}</p>}

        <div className="mt-2 text-xs text-text-muted">
          {syncStatus?.last_finished_at ? (
            <>Last synced: {new Date(syncStatus.last_finished_at).toLocaleString()}</>
          ) : (
            <>No sync recorded yet this session.</>
          )}
        </div>
        {syncStatus?.last_error && (
          <p className="mt-1 text-xs text-status-amber">Last sync error: {syncStatus.last_error}</p>
        )}
      </Card>
    </div>
  )
}
