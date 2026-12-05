/* Google Health connection: a status pill in words, how old the sign-in is,
   and — when it's expired or about to — a prominent Reconnect action. */

import { useState } from 'react'
import { formatNumber } from '../../lib/format'
import { Card, StatusPill } from '../ui'
import {
  type ConnectionState,
  TOKEN_LIFETIME_DAYS,
  expiryCountdown,
  expiryNotifyEnabled,
  notificationsSupported,
  setExpiryNotify,
} from './settingsLogic'

const linkButton =
  'inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full px-[22px] py-2.5 font-heading font-bold'

/** Opt-in browser notification (off by default). Permission is only asked
    when this is switched on. */
function ExpiryNotifyToggle() {
  const [on, setOn] = useState(expiryNotifyEnabled() && Notification.permission === 'granted')
  const [denied, setDenied] = useState(false)
  async function toggle() {
    const next = await setExpiryNotify(!on)
    setDenied(!on && !next)
    setOn(next)
  }
  return (
    <div className="mt-5 border-t border-border pt-4">
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input type="checkbox" checked={on} onChange={toggle} className="size-5 accent-[var(--main-text)]" />
        <span className="font-medium">Notify me once a day when the sign-in is close to expiring</span>
      </label>
      <p className="m-0 mt-1 text-sm text-fg-muted">
        Shown by your browser while the dashboard is open, from day 5. Off unless you turn it on.
      </p>
      {denied && <p className="m-0 mt-1 text-sm font-semibold text-warn-text">The browser did not allow notifications.</p>}
    </div>
  )
}

export function ConnectionCard({ state, loading }: { state?: ConnectionState; loading: boolean }) {
  const urgent = state?.kind === 'expired' || state?.kind === 'disconnected'
  const soon = state?.kind === 'expiring'

  return (
    <Card
      as="section"
      aria-labelledby="settings-connection"
      style={urgent || soon ? { borderTop: '4px solid var(--warn)' } : { borderTop: '4px solid var(--good)' }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="settings-connection" className="font-heading text-[1.375rem] leading-tight font-bold">
          Google Health connection
        </h2>
        {state?.kind === 'ok' && <StatusPill status="good">Connected</StatusPill>}
        {state?.kind === 'expiring' && <StatusPill status="warn" icon="clock">Expires soon</StatusPill>}
        {state?.kind === 'expired' && <StatusPill status="warn" icon="alert">Reconnect needed</StatusPill>}
        {state?.kind === 'disconnected' && <StatusPill status="warn" icon="alert">Not connected</StatusPill>}
      </div>

      {loading && <p className="m-0 text-fg-muted">Checking the connection…</p>}

      {state?.kind === 'disconnected' && (
        <p className="m-0 text-fg">Connect your Google account to start pulling Fitbit data into this dashboard.</p>
      )}

      {state?.kind === 'expired' && (
        <div className="grid gap-1.5">
          <p className="m-0 text-lg font-semibold text-fg">Sign in again to resume syncing.</p>
          <p className="m-0 text-[0.9375rem] text-fg-muted">
            {state.rejected ? 'Google rejected the stored sign-in on the last sync. ' : ''}
            You signed in {formatNumber(state.ageDays, 1)} days ago, and Google's test-mode access lasts about{' '}
            {TOKEN_LIFETIME_DAYS} days. Your data so far is kept.
          </p>
        </div>
      )}

      {state?.kind === 'expiring' && (
        <div className="grid gap-1.5">
          <p className="m-0 text-lg font-semibold text-fg">{expiryCountdown(state)}</p>
          <p className="m-0 text-[0.9375rem] text-fg-muted">
            Reconnect and the {TOKEN_LIFETIME_DAYS}-day clock restarts, so syncing doesn't pause.
          </p>
        </div>
      )}

      {state?.kind === 'ok' && (
        <p className="m-0 text-fg">
          Signed in {formatNumber(state.ageDays, 1)} days ago.{' '}
          <span className="text-fg-muted">
            Good for about {state.daysLeft} more {state.daysLeft === 1 ? 'day' : 'days'}; this page will remind you before it
            runs out.
          </span>
        </p>
      )}

      {state && (
        <div className="mt-5">
          <a
            href="/auth/login"
            className={`${linkButton} ${urgent || soon ? 'bg-main-text text-on-main' : 'border border-border bg-surface-2 text-fg'}`}
          >
            {state.kind === 'disconnected' ? 'Connect Google Health' : urgent || soon ? 'Reconnect Google Health' : 'Reconnect early'}
          </a>
        </div>
      )}
      {(state?.kind === 'ok' || state?.kind === 'expiring') && notificationsSupported() && <ExpiryNotifyToggle />}
    </Card>
  )
}
