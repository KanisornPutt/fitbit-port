/* Pure helpers for the Settings page: what the Google Health connection's
   state really is (the backend's `expired` is the 1-hour access token, which
   refreshes itself; the thing that actually dies is the Testing-mode refresh
   token after ~7 days), and readable sync results. */

import type { SyncStatus } from '../../lib/api'

export type AuthStatus = {
  connected: boolean
  expired?: boolean
  age_days?: number
  reconnect_recommended?: boolean
  obtained_at?: string
}

/** Testing-mode refresh tokens expire ~7 days after sign-in
    (functional-requirements.md, `/auth/status`). */
export const TOKEN_LIFETIME_DAYS = 7

export type ConnectionState =
  | { kind: 'disconnected' }
  | { kind: 'expired'; ageDays: number; rejected: boolean }
  | { kind: 'expiring'; ageDays: number; hoursLeft: number }
  | { kind: 'ok'; ageDays: number; daysLeft: number }

function isTokenError(message: string | undefined | null): boolean {
  if (!message) return false
  return /oauth2\.googleapis\.com\/token|invalid_grant|unauthori[sz]ed|401/i.test(message)
}

/** True when the last sync failed because Google refused the sign-in token.
    A sync that started before the current sign-in can't speak for it, so its
    failures are ignored (otherwise a fresh reconnect still reads "expired"). */
export function tokenRejected(sync: SyncStatus | undefined, signedInAt?: string): boolean {
  if (!sync) return false
  if (signedInAt && sync.last_started_at && Date.parse(sync.last_started_at) < Date.parse(signedInAt)) return false
  if (isTokenError(sync.last_error)) return true
  const results = sync.last_result ?? []
  const errors = results.filter((r) => r.status === 'error')
  return errors.length > 0 && errors.every((r) => isTokenError(r.error))
}

export function connectionState(auth: AuthStatus, sync?: SyncStatus): ConnectionState {
  if (!auth.connected) return { kind: 'disconnected' }
  const ageDays = auth.age_days ?? 0
  const rejected = tokenRejected(sync, auth.obtained_at)
  if (rejected || ageDays >= TOKEN_LIFETIME_DAYS) return { kind: 'expired', ageDays, rejected }
  if (auth.reconnect_recommended) {
    return { kind: 'expiring', ageDays, hoursLeft: Math.max(1, Math.round((TOKEN_LIFETIME_DAYS - ageDays) * 24)) }
  }
  return { kind: 'ok', ageDays, daysLeft: Math.max(1, Math.floor(TOKEN_LIFETIME_DAYS - ageDays)) }
}

/** "active-zone-minutes" -> "Active zone minutes"; "heart-rate" -> "Heart rate". */
export function dataTypeLabel(dataType: string): string {
  const words = dataType.replace(/[-_]/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Short, human version of a sync error. */
export function errorSummary(message: string | undefined): string {
  if (!message) return 'Failed'
  if (isTokenError(message)) return 'Google rejected the sign-in'
  if (/timed? ?out|timeout/i.test(message)) return 'Timed out'
  if (/429|rate/i.test(message)) return 'Rate limited'
  const first = message.split('\n')[0]
  return first.length > 80 ? `${first.slice(0, 77)}…` : first
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime())
  const min = Math.round(diff / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} ${d === 1 ? 'day' : 'days'} ago`
}

/** "Mon, Nov 30 · 1:55 PM" in the viewer's local time. */
export function formatStamp(iso: string): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${day} · ${time}`
}
