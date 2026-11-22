import { useQuery } from '@tanstack/react-query'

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
  const { data, isLoading } = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus })

  return (
    <div className="p-6">
      <h2 className="text-lg font-medium mb-2">Settings</h2>
      {isLoading && <p>Checking connection...</p>}
      {data && !data.connected && (
        <a href="/auth/login" className="text-blue-600 underline">
          Connect Google Health
        </a>
      )}
      {data?.connected && (
        <div>
          <p>Connected ({data.age_days} days ago)</p>
          {data.reconnect_recommended && (
            <a href="/auth/login" className="text-amber-600 underline">
              Token expiring soon — reconnect
            </a>
          )}
        </div>
      )}
    </div>
  )
}
