/* Background-service switch API (R7-02). GET 404 means demo mode: no switch. */

export type ServiceState = 'on' | 'off' | 'not_installed' | 'unavailable'

export type ServiceStatus = {
  state: ServiceState
  running: boolean
  /** True when the backend answering this request is the service itself. */
  served_by_service: boolean
  /** Set by PUT when the backend will stop itself right after replying. */
  stopping?: boolean
}

/** Resolves null in demo mode (the endpoint is hidden). */
export async function fetchService(): Promise<ServiceStatus | null> {
  const res = await fetch('/api/service')
  if (res.status === 404) return null
  if (!res.ok) throw new Error('failed to load service status')
  return res.json()
}

export async function setService(enabled: boolean): Promise<ServiceStatus> {
  const res = await fetch('/api/service', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(typeof body.detail === 'string' ? body.detail : "Couldn't change the background service.")
  }
  return res.json()
}
