/* The app's mark: two leaves forming a heart (icon option B3, see
   docs/design/icon-options.html). Drawn without the app icon's light tile so it
   sits on the sidebar in both themes. Same paths as frontend/scripts/icons/icon.svg. */

import { useId } from 'react'

export function Logo({ size = 36 }: { size?: number }) {
  const grad = useId()
  return (
    <svg width={size} height={size} viewBox="12 20 76 64" aria-hidden="true" focusable="false" className="shrink-0">
      <defs>
        <linearGradient id={grad} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4fb684" />
          <stop offset="1" stopColor="#226f54" />
        </linearGradient>
      </defs>
      <path d="M48 80 C20 66 14 42 27 24 C42 30 49 52 48 80Z" fill={`url(#${grad})`} />
      <path d="M52 80 C80 66 86 42 73 24 C58 30 51 52 52 80Z" fill="#87c38f" />
    </svg>
  )
}
