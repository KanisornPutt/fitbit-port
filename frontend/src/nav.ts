/* The 9 pages, in sidebar order. `tab` pages get their own phone tab (max 4,
   plus More for the rest): Today, Journal, Coach, Sleep. routes.tsx maps each path to its page component. */

import type { IconName } from './components/icons'

export type NavItem = { path: string; label: string; icon: IconName; tab?: boolean }

export const NAV: NavItem[] = [
  { path: '/today', label: 'Today', icon: 'today', tab: true },
  { path: '/journal', label: 'Journal', icon: 'journal', tab: true },
  { path: '/coach', label: 'Coach', icon: 'chat', tab: true },
  { path: '/sleep', label: 'Sleep', icon: 'sleep', tab: true },
  { path: '/vitals', label: 'Vitals', icon: 'vitals' },
  { path: '/activity', label: 'Activity', icon: 'activity' },
  { path: '/insights', label: 'Insights', icon: 'insights' },
  { path: '/goals', label: 'Goals', icon: 'goals' },
  { path: '/settings', label: 'Settings', icon: 'settings' },
]

export const DEFAULT_PATH = '/today'
