/* Line icons ported from the reference mockup's <symbol> set
   (design/mockups/direction-c/index.html). 24×24 for nav, 16×16 for
   status/inline. They inherit colour via currentColor and are decorative
   (aria-hidden) — pair them with words. */

import type { ReactElement, SVGProps } from 'react'

export type IconName =
  | 'today'
  | 'journal'
  | 'sleep'
  | 'vitals'
  | 'activity'
  | 'insights'
  | 'goals'
  | 'settings'
  | 'more'
  | 'up'
  | 'down'
  | 'check'
  | 'clock'
  | 'info'
  | 'alert'
  | 'sun'
  | 'moon'
  | 'auto'
  | 'close'
  | 'chat'
  | 'history'
  | 'plus'
  | 'send'
  | 'stop'
  | 'pin'
  | 'expand'
  | 'sidepanel'
  | 'trash'
  | 'search'

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const PATHS: Record<IconName, { viewBox: string; body: ReactElement }> = {
  today: { viewBox: '0 0 24 24', body: <g {...STROKE}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></g> },
  journal: { viewBox: '0 0 24 24', body: <g {...STROKE}><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6" /></g> },
  sleep: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /> },
  vitals: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M3 12h4l2-5 4 10 2-5h6" /> },
  activity: { viewBox: '0 0 24 24', body: <g {...STROKE}><circle cx="13" cy="4.5" r="1.8" /><path d="M8 21l3-6 3 3v3M7 11l3-3h4l3 4h3M11 8l-1 5" /></g> },
  insights: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /> },
  goals: { viewBox: '0 0 24 24', body: <g fill="none" stroke="currentColor" strokeWidth={1.8}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></g> },
  settings: { viewBox: '0 0 24 24', body: <g {...STROKE}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></g> },
  more: { viewBox: '0 0 24 24', body: <g fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></g> },
  up: { viewBox: '0 0 16 16', body: <path fill="currentColor" d="M8 2.5l5.5 9.5h-11z" /> },
  down: { viewBox: '0 0 16 16', body: <path fill="currentColor" d="M8 13.5L2.5 4h11z" /> },
  check: { viewBox: '0 0 16 16', body: <path fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" d="M3 8.5l3.2 3L13 4.5" /> },
  clock: { viewBox: '0 0 16 16', body: <g fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><circle cx="8" cy="8" r="6" /><path d="M8 4.8V8l2.2 1.4" /></g> },
  info: { viewBox: '0 0 16 16', body: <g fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round"><circle cx="8" cy="8" r="6.2" /><path d="M8 7.3v3.7M8 5h.01" /></g> },
  alert: { viewBox: '0 0 16 16', body: <g fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M8 2l6.5 11.5h-13z" /><path d="M8 6.5v3M8 11.6h.01" /></g> },
  sun: { viewBox: '0 0 24 24', body: <g fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></g> },
  moon: { viewBox: '0 0 24 24', body: <path fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /> },
  auto: { viewBox: '0 0 16 16', body: <g><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth={1.8} /><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" /></g> },
  close: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M6 6l12 12M18 6L6 18" /> },
  chat: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M4 5h16v11H8l-4 4z" /> },
  history: { viewBox: '0 0 24 24', body: <g {...STROKE}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></g> },
  plus: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M12 5v14M5 12h14" /> },
  send: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M5 12h13M13 6l6 6-6 6" /> },
  stop: { viewBox: '0 0 24 24', body: <rect {...STROKE} x="7" y="7" width="10" height="10" rx="2" /> },
  pin: { viewBox: '0 0 24 24', body: <g {...STROKE}><path d="M9 4h6l-1 6 3 3H7l3-3z" /><path d="M12 13v7" /></g> },
  expand: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /> },
  sidepanel: { viewBox: '0 0 24 24', body: <g {...STROKE}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></g> },
  trash: { viewBox: '0 0 24 24', body: <path {...STROKE} d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /> },
  search: { viewBox: '0 0 24 24', body: <g {...STROKE}><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></g> },
}

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  const { viewBox, body } = PATHS[name]
  return (
    <svg width={size} height={size} viewBox={viewBox} aria-hidden="true" focusable="false" className="shrink-0" {...rest}>
      {body}
    </svg>
  )
}
