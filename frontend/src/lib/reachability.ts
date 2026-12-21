/* "Can't reach FitBit Port" state (release 0.14, D-A1). A failed query or mutation that is
   not a 4xx (a network TypeError, or a 5xx from the dev proxy / nginx) triggers a probe of
   GET /health. Only a failed probe shows the banner, so a single flaky request never does.
   While the banner is shown the probe repeats on a backoff (3s, 6s, 12s, then 30s) and on
   the window coming back online or visible; a light heartbeat runs every 60s while the tab
   is visible. A good probe hides the banner and calls the recovery handler (refetch). */

import { useSyncExternalStore } from 'react'

export const BACKOFF_MS = [3000, 6000, 12000, 30000]
export const HEARTBEAT_MS = 60_000

let unreachable = false
let attempt = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
let heartbeatTimer: ReturnType<typeof setInterval> | undefined
let inFlight: Promise<boolean> | null = null
let onRecover: (() => void) | null = null
let watchers = 0
const listeners = new Set<() => void>()

function set(next: boolean) {
  if (unreachable === next) return
  unreachable = next
  listeners.forEach((l) => l())
}

export function subscribe(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
export const getUnreachable = () => unreachable

export function useUnreachable(): boolean {
  return useSyncExternalStore(subscribe, getUnreachable, () => false)
}

/** What runs when the server comes back (the app refetches its active queries). */
export function setRecoverHandler(fn: (() => void) | null) {
  onRecover = fn
}

/** True when the server answered 200 with {status: "ok"}. Never throws. */
export async function checkHealth(): Promise<boolean> {
  try {
    const res = await fetch('/health', { cache: 'no-store' })
    if (!res.ok) return false
    const body = await res.json()
    return body?.status === 'ok'
  } catch {
    return false
  }
}

function clearRetry() {
  if (retryTimer !== undefined) clearTimeout(retryTimer)
  retryTimer = undefined
}

function scheduleRetry() {
  clearRetry()
  const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
  attempt += 1
  retryTimer = setTimeout(() => void probe(), delay)
}

/** Probe now (one at a time). Updates the banner and returns whether the server is reachable. */
export function probe(): Promise<boolean> {
  if (inFlight) return inFlight
  clearRetry()
  inFlight = checkHealth()
    .then((ok) => {
      inFlight = null
      if (ok) {
        const wasDown = unreachable
        attempt = 0
        set(false)
        if (wasDown) onRecover?.()
      } else {
        if (!unreachable) attempt = 0
        set(true)
        scheduleRetry()
      }
      return ok
    })
  return inFlight
}

/** HTTP status of a failed request, when the error carries one. */
export function errorStatus(error: unknown): number | undefined {
  const s = (error as { status?: unknown } | null)?.status
  return typeof s === 'number' ? s : undefined
}

/** Called for every failed query/mutation. 4xx never counts; anything else gets a probe. */
export function reportFailure(error: unknown) {
  const status = errorStatus(error)
  if (status !== undefined && status >= 400 && status < 500) return
  if (unreachable) return // the backoff is already probing
  void probe()
}

/** Start the heartbeat and the online/visible listeners (the banner mounts this). */
export function watch(): () => void {
  watchers += 1
  if (watchers === 1) {
    heartbeatTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void probe()
    }, HEARTBEAT_MS)
    window.addEventListener('online', onWake)
    document.addEventListener('visibilitychange', onVisible)
  }
  return () => {
    watchers -= 1
    if (watchers === 0) {
      if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer)
      heartbeatTimer = undefined
      window.removeEventListener('online', onWake)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }
}
function onWake() {
  if (unreachable) void probe()
}
function onVisible() {
  if (document.visibilityState === 'visible' && unreachable) void probe()
}

/** Tests only. */
export function resetReachability() {
  clearRetry()
  unreachable = false
  attempt = 0
  inFlight = null
  listeners.forEach((l) => l())
}
