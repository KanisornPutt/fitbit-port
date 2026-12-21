/* GET /api/app-info (release 0.14, D-A3): whether this backend runs on a desktop ("local",
   the default) or on a server. Anything unknown (loading, failed, odd answer) counts as local. */

import { useQuery } from '@tanstack/react-query'

export type AppInfo = { deploy_mode: 'local' | 'server'; version?: string }

export async function fetchAppInfo(): Promise<AppInfo> {
  const res = await fetch('/api/app-info')
  if (!res.ok) throw new Error(`Couldn't read the app info (${res.status})`)
  return res.json()
}

export function useAppInfo() {
  const query = useQuery({ queryKey: ['app-info'], queryFn: fetchAppInfo, staleTime: Infinity, retry: false })
  return { ...query, isServer: query.data?.deploy_mode === 'server' }
}

export const TOO_BIG = 'This file is bigger than the server accepts.'

/** Send one file as the raw request body (server mode replaces the native picker with this). */
export async function uploadFile<T>(url: string, file: File): Promise<T> {
  const res = await fetch(`${url}?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  })
  if (res.status === 413) throw new Error(TOO_BIG)
  if (!res.ok) {
    let detail = ''
    try {
      const body = await res.json()
      detail = typeof body.detail === 'string' ? body.detail : ''
    } catch {
      /* no body */
    }
    throw new Error(detail || `The upload failed (${res.status})`)
  }
  return res.json()
}
