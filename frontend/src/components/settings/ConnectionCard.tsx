/* Google Health connection: a status pill in words, how old the sign-in is,
   and — when it's expired or about to — a prominent Reconnect action. */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useAppInfo } from '../../lib/appInfo'
import { formatNumber } from '../../lib/format'
import { Button, Card, StatusPill } from '../ui'
import { Modal } from './Modal'
import { CARD_CONTAINER, ZoneRow } from './Zones'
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
  const boxId = useId()
  async function toggle() {
    const next = await setExpiryNotify(!on)
    setDenied(!on && !next)
    setOn(next)
  }
  return (
    <div
      data-zones=""
      className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 border-t border-border pt-4 @[640px]:mt-5 @[640px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @[640px]:items-start @[640px]:gap-x-10 @[640px]:pt-5"
    >
      <label className="col-start-1 row-start-1 flex min-h-11 min-w-11 cursor-pointer items-center @[640px]:col-start-2 @[640px]:row-span-2 @[640px]:self-start">
        <input type="checkbox" id={boxId} checked={on} onChange={toggle} className="size-5 accent-[var(--main-text)]" />
      </label>
      <label
        htmlFor={boxId}
        className="col-start-2 row-start-1 flex min-h-11 cursor-pointer items-center font-medium @[640px]:col-start-1"
      >
        Notify me once a day when the sign-in is close to expiring
      </label>
      <p className="col-span-2 row-start-2 m-0 mt-1 text-sm text-fg-muted @[640px]:col-span-1 @[640px]:col-start-1">
        Shown by your browser while the dashboard is open, from day 5. Off unless you turn it on.
      </p>
      {denied && (
        <p className="col-span-2 m-0 mt-1 text-sm font-semibold text-warn-text @[640px]:col-span-1 @[640px]:col-start-1">
          The browser did not allow notifications.
        </p>
      )}
    </div>
  )
}

export async function disconnectGoogle(): Promise<{ connected: false; revoked: boolean | null }> {
  const res = await fetch('/auth/disconnect', { method: 'POST' })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Disconnecting failed (${res.status})`)
  }
  return res.json()
}

function DisconnectDialog({
  running,
  error,
  onCancel,
  onConfirm,
}: {
  running: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <Modal title="Disconnect Google Health?" onClose={onCancel} busy={running} initialFocusRef={cancelRef}>
      <p className="m-0 mt-3 text-fg-muted">
        Syncing stops and the sign-in is removed (and revoked at Google). Your data stays. You can connect again later, but only with
        the same Google account.
      </p>
      {error && (
        <p role="alert" className="m-0 mt-3 rounded-xl bg-attention-bg px-3.5 py-2.5 text-sm font-semibold text-attention-text">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap-reverse justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          disabled={running}
          onClick={onCancel}
          className="min-h-11 rounded-full px-[18px] font-semibold text-fg-muted hover:text-fg disabled:opacity-45"
        >
          Cancel
        </button>
        <Button type="button" disabled={running} onClick={onConfirm} className="min-h-11 py-0">
          Disconnect
        </Button>
      </div>
    </Modal>
  )
}

export function ConnectionCard({
  state,
  loading,
  accountKnown = false,
}: {
  state?: ConnectionState
  loading: boolean
  /** An account is saved with the data: a disconnected card then says the data is waiting for it. */
  accountKnown?: boolean
}) {
  const client = useQueryClient()
  const { isServer } = useAppInfo()
  const [confirming, setConfirming] = useState(false)
  const disconnect = useMutation({
    mutationFn: disconnectGoogle,
    onSuccess: () => {
      setConfirming(false)
      void client.invalidateQueries({ queryKey: ['auth-status'] })
    },
  })
  const connected = state && state.kind !== 'disconnected'
  const urgent = state?.kind === 'expired' || state?.kind === 'disconnected'
  const soon = state?.kind === 'expiring'

  return (
    <Card
      as="section"
      id="sec-connection"
      aria-labelledby="settings-connection"
      className={CARD_CONTAINER}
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

      <ZoneRow
        first
        left={
          <>
            {loading && <p className="m-0 text-fg-muted">Checking the connection…</p>}

            {state?.kind === 'disconnected' && (
              <p className="m-0 text-fg">
                {accountKnown
                  ? 'Disconnected. Your data is kept and syncing is paused. Connect again with the same Google account to resume.'
                  : 'No account is connected and there is no data yet. Connect your Google account to start pulling Fitbit data into this dashboard.'}
              </p>
            )}

            {disconnect.isSuccess && (
              <p role="status" className="m-0 text-sm text-fg-muted">
                {disconnect.data.revoked === false
                  ? "Disconnected here. Google couldn't be reached to revoke the sign-in, so you may remove it in your Google account's security settings."
                  : 'Disconnected. The sign-in was revoked at Google.'}
              </p>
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

          </>
        }
        right={
          state && (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <a
                href="/auth/login"
                className={`${linkButton} ${urgent || soon ? 'bg-main-text text-on-main' : 'border border-border bg-surface-2 text-fg'}`}
              >
                {state.kind === 'disconnected' ? 'Connect Google Health' : urgent || soon ? 'Reconnect Google Health' : 'Reconnect early'}
              </a>
              {connected && (
                <button
                  type="button"
                  onClick={() => {
                    disconnect.reset()
                    setConfirming(true)
                  }}
                  className="min-h-[46px] rounded-full border border-border px-[22px] font-semibold text-fg-muted hover:bg-surface-2 hover:text-fg"
                >
                  Disconnect
                </button>
              )}
            </div>
          )
        }
      />
      {isServer && <p className="m-0 mt-4 text-sm text-fg-muted">Running on a server</p>}
      {(state?.kind === 'ok' || state?.kind === 'expiring') && notificationsSupported() && <ExpiryNotifyToggle />}
      {confirming && (
        <DisconnectDialog
          running={disconnect.isPending}
          error={disconnect.isError ? disconnect.error.message : null}
          onCancel={() => setConfirming(false)}
          onConfirm={() => disconnect.mutate()}
        />
      )}
    </Card>
  )
}
