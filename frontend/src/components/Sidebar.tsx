/* Persistent left sidebar nav, replacing the old top-tab bar — per
   docs/v.0.1/design-system.md's "Layout patterns" (openfit-inspired). */

import { useQuery } from '@tanstack/react-query'

export type PageName = 'Today' | 'Journal' | 'Sleep' | 'Vitals' | 'Activity' | 'Insights' | 'Goals' | 'Settings'

type NavItem = { name: PageName; label: string; dotColor: string }

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Wellbeing',
    items: [
      { name: 'Today', label: 'Today', dotColor: 'bg-accent' },
      { name: 'Journal', label: 'Journal', dotColor: 'bg-status-red' },
      { name: 'Sleep', label: 'Sleep', dotColor: 'bg-ring-sleep' },
      { name: 'Vitals', label: 'Vitals', dotColor: 'bg-ring-strain' },
      { name: 'Activity', label: 'Activity', dotColor: 'bg-status-green' },
      { name: 'Insights', label: 'Insights', dotColor: 'bg-status-amber' },
      { name: 'Goals', label: 'Goals', dotColor: 'bg-ring-recovery' },
    ],
  },
  {
    label: 'Management',
    items: [{ name: 'Settings', label: 'Settings', dotColor: 'bg-text-muted' }],
  },
]

async function fetchAuthStatus() {
  const res = await fetch('/auth/status')
  return res.json() as Promise<{ connected: boolean }>
}

export function Sidebar({ page, onNavigate }: { page: PageName; onNavigate: (page: PageName) => void }) {
  const { data } = useQuery({ queryKey: ['auth-status'], queryFn: fetchAuthStatus, staleTime: 60_000 })

  return (
    <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col self-start border-r border-border-card bg-bg-card">
      <div className="flex items-center gap-2 px-5 py-5">
        <span className="h-2.5 w-2.5 rounded-full bg-accent" />
        <span className="text-sm font-semibold tracking-wide text-text-primary">FitBit Port</span>
      </div>

      <nav className="flex-1 space-y-6 px-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 px-2 text-xs font-semibold uppercase tracking-wider text-text-muted">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.name === page
                return (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => onNavigate(item.name)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
                      active ? 'bg-accent-soft text-text-primary' : 'text-text-secondary hover:bg-white/5'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${item.dotColor}`} />
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-border-card px-5 py-4 text-xs text-text-muted">
        <span className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${data?.connected ? 'bg-status-green' : 'bg-status-amber'}`} />
        {data?.connected ? 'Connected' : 'Not connected'}
      </div>
    </aside>
  )
}
