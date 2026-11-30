/* Icons for factors, habits and the check-in chrome, ported from the approved
   mockup's symbol set. Decorative: always paired with a word. */

import type { ReactElement } from 'react'

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const BODY: Record<string, ReactElement> = {
  // factors
  health: <g {...S}><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></g>,
  sleep: <path {...S} d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  fitness: <g {...S}><circle cx="13" cy="4.5" r="1.8" /><path d="M8 21l3-6 3 3v3M7 11l3-3h4l3 4h3M11 8l-1 5" /></g>,
  food_drink: <g {...S}><path d="M17 3v18M17 3c-2 1.5-3 4-3 7h3M6 3v5a2 2 0 0 0 4 0V3M8 8v13" /></g>,
  work: <g {...S}><path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" /></g>,
  money: <g {...S}><circle cx="12" cy="12" r="9" /><path d="M14.5 9.3c-.5-.8-1.4-1.3-2.5-1.3-1.5 0-2.5.8-2.5 2 0 2.8 5 1.4 5 4 0 1.2-1 2-2.5 2-1.1 0-2-.5-2.5-1.3M12 6.5V8M12 16v1.5" /></g>,
  partner: <path {...S} d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  family: <g {...S}><path d="M3.5 11L12 4l8.5 7M6 10v10h12V10M10 20v-5h4v5" /></g>,
  friends: <g {...S}><circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.4" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15.5 14.3c3 0 5 1.8 5.5 5.2" /></g>,
  social_life: <path {...S} d="M4 5h16v11H10l-4 4v-4H4z" />,
  self_care: <path {...S} d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />,
  hobbies: <g {...S}><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></g>,
  weather: <g {...S}><path d="M3 12a9 9 0 0 1 18 0zM12 12v6a2 2 0 0 0 4 0" /></g>,
  travel: <g {...S}><path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z" /><circle cx="12" cy="11" r="2.4" /></g>,
  // habits
  caffeine: <g {...S}><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3" /></g>,
  alcohol: <g {...S}><path d="M7 3h10l-1 7a4 4 0 0 1-8 0zM12 14v7M8.5 21h7" /></g>,
  late_meal: <g {...S}><path d="M17 3v18M17 3c-2 1.5-3 4-3 7h3M6 3v5a2 2 0 0 0 4 0V3M8 8v13" /></g>,
  stress: <path {...S} d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  gym: <g {...S}><path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12" /></g>,
  // chrome
  plus: <path {...S} d="M12 5v14M5 12h14" />,
  edit: <g {...S}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></g>,
  lock: <g {...S}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></g>,
  chev: <path {...S} d="M6 9l6 6 6-6" />,
  cloud: <path {...S} strokeWidth={2} d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.3 4.4 4.4 0 0 0 7 18z" />,
  sunny: <g {...S} strokeWidth={2}><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></g>,
  close: <path {...S} d="M6 6l12 12M18 6L6 18" />,
  info: <g {...S} strokeWidth={1.7}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></g>,
  tick: <path {...S} strokeWidth={2.2} d="M5 12.5l4.2 4L19 7" />,
}

export type CheckInIconName = keyof typeof BODY

/** `id` may be any factor/habit id; unknown ids get a neutral dot. */
export function GlyphIcon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  const body = BODY[name] ?? <circle cx="12" cy="12" r="3" fill="currentColor" />
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={`shrink-0 ${className ?? ''}`}>
      {body}
    </svg>
  )
}
