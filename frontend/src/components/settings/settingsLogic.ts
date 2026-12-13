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
  /** An account is saved with the data (false on a fresh install and after a wipe). */
  account_known?: boolean
}

/** Testing-mode refresh tokens expire ~7 days after sign-in
    (functional-requirements.md, `/auth/status`). */
export const TOKEN_LIFETIME_DAYS = 7

/** The countdown (and the optional notification) start on day 5 (R3-03). */
export const EXPIRY_WARNING_FROM_DAY = 5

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
  if (ageDays >= EXPIRY_WARNING_FROM_DAY) {
    return { kind: 'expiring', ageDays, hoursLeft: Math.max(1, Math.round((TOKEN_LIFETIME_DAYS - ageDays) * 24)) }
  }
  return { kind: 'ok', ageDays, daysLeft: Math.max(1, Math.floor(TOKEN_LIFETIME_DAYS - ageDays)) }
}

/** "Sign-in expires in about 2 days — reconnect any time". Hours inside the last day. */
export function expiryCountdown(state: Extract<ConnectionState, { kind: 'expiring' }>): string {
  const left =
    state.hoursLeft < 24
      ? `${state.hoursLeft} ${state.hoursLeft === 1 ? 'hour' : 'hours'}`
      : `${Math.round(state.hoursLeft / 24)} ${Math.round(state.hoursLeft / 24) === 1 ? 'day' : 'days'}`
  return `Sign-in expires in about ${left} — reconnect any time`
}

/* ---- Optional browser notification (R3-03). Off by default; localStorage can
   throw (private mode, blocked storage), so every access is guarded. ---- */

const NOTIFY_KEY = 'fitbit-port:expiry-notify'
const NOTIFIED_KEY = 'fitbit-port:expiry-notified-on'

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStore(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: the preference just won't persist */
  }
}

export const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window
export const expiryNotifyEnabled = () => readStore(NOTIFY_KEY) === '1'

/** Turn the notification on or off. Permission is requested only here, on the
    user's click; it stays off if they decline. Resolves to the resulting state. */
export async function setExpiryNotify(on: boolean): Promise<boolean> {
  if (!on) {
    writeStore(NOTIFY_KEY, null)
    return false
  }
  if (!notificationsSupported()) return false
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  if (permission !== 'granted') return false
  writeStore(NOTIFY_KEY, '1')
  return true
}

const localDay = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

/** True when a notification should fire now: enabled, permitted, in the warning
    window, and not already shown today. */
export function shouldNotifyExpiry(state: ConnectionState | undefined, now: Date = new Date()): boolean {
  if (state?.kind !== 'expiring' || !notificationsSupported()) return false
  if (!expiryNotifyEnabled() || Notification.permission !== 'granted') return false
  return readStore(NOTIFIED_KEY) !== localDay(now)
}

let firedOn: string | null = null // in-memory backstop if storage is unavailable

/** Test hook: forget the in-memory "already fired" marker. */
export const resetExpiryNotifyMemory = () => {
  firedOn = null
}

/** Fire the once-a-day notification if due. Returns whether it fired. */
export function notifyExpiryIfDue(state: ConnectionState | undefined, now: Date = new Date()): boolean {
  if (state?.kind !== 'expiring' || firedOn === localDay(now) || !shouldNotifyExpiry(state, now)) return false
  firedOn = localDay(now)
  writeStore(NOTIFIED_KEY, localDay(now))
  new Notification('FitBit Port', { body: expiryCountdown(state) })
  return true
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

/** Highlight "Last synced" once it is older than this (R3-05). */
export const STALE_SYNC_HOURS = 2

export function syncIsStale(iso: string | null | undefined, now: number = Date.now()): boolean {
  if (!iso) return false
  return now - new Date(iso).getTime() > STALE_SYNC_HOURS * 3_600_000
}
