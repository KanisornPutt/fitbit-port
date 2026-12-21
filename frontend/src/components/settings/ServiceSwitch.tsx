/* "Keep syncing when the dashboard is closed": on/off switch for the optional
   systemd user service (docs/guides/background-service.md). States in plain
   words. Turning it off while this dashboard is served by the service stops the
   backend itself, so the page says so and polling stops. Hidden in demo mode. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppInfo } from '../../lib/appInfo'
import { WhyDisabled } from '../ui'
import { ZoneRow } from './Zones'
import { type ServiceState, fetchService, setService } from './serviceApi'

const STATE_TEXT: Record<ServiceState, string> = {
  on: 'On: syncs every 30 minutes, starts at login',
  off: 'Off',
  not_installed: 'Not installed',
  unavailable: 'Not available on this system',
}

export function ServiceSwitch({ stopping, onStopping }: { stopping: boolean; onStopping: () => void }) {
  const client = useQueryClient()
  const { isServer } = useAppInfo()
  const query = useQuery({ queryKey: ['service'], queryFn: fetchService, enabled: !stopping && !isServer, retry: false })
  const change = useMutation({
    mutationFn: setService,
    onSuccess: (data) => {
      client.setQueryData(['service'], data)
      if (data.stopping) onStopping()
    },
  })
  if (isServer) return null // a server has no desktop service to switch
  const data = query.data ?? (stopping ? { state: 'off' as const, running: false, served_by_service: true } : query.data)
  if (data === null) return null // demo mode: no service switch
  if (!data) return query.isError ? <ServiceError /> : null

  const on = data.state === 'on'
  // Lasting reasons get a tooltip; "a request is running" just greys the switch for a moment.
  const why = stopping
    ? 'The backend is stopping, so this can no longer be changed.'
    : data.state === 'unavailable'
      ? "Background syncing isn't available on this system."
      : null
  const text = stopping ? 'Off' : change.isPending ? (on ? 'Turning off…' : 'Turning on…') : STATE_TEXT[data.state]

  return (
    <>
      <ZoneRow
        className="mt-5 flex items-center justify-between gap-4 border-t border-border pt-4"
        left={
          <div className="min-w-0">
            <div id="service-label" className="font-semibold">
              Keep syncing when the dashboard is closed
            </div>
            <div id="service-help" className="text-sm text-fg-muted">
              {text}
            </div>
          </div>
        }
        right={
          <WhyDisabled reason={why} align="end">
            <button
              type="button"
              role="switch"
              aria-checked={on && !stopping}
              aria-labelledby="service-label"
              aria-describedby="service-help"
              disabled={change.isPending}
              onClick={() => {
                change.reset()
                change.mutate(!on)
              }}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-12 items-center rounded-full border border-border p-0.5 transition-colors ${on && !stopping ? 'bg-main' : 'bg-track'}`}
              >
                <span className={`size-5 rounded-full bg-surface shadow transition-transform ${on && !stopping ? 'translate-x-5' : ''}`} />
              </span>
            </button>
          </WhyDisabled>
        }
        rightClassName="@[640px]:justify-items-start"
      />
      <p role="status" aria-live="polite" className="m-0 mt-2 text-sm font-semibold text-warn-text empty:hidden">
        {stopping && <span className="text-fg">The backend is stopping. Start it again with make dev.</span>}
        {change.isError && change.error.message}
      </p>
    </>
  )
}

function ServiceError() {
  return <p className="mt-5 border-t border-border pt-4 text-sm font-semibold text-warn-text">Couldn't check the background service.</p>
}
