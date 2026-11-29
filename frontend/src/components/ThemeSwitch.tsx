/* Auto · Light · Dark segmented switch (design-system.md, "Theme"). States the
   current mode in words, e.g. "Auto · light until 7:00 PM". `compact` is the
   phone variant (one row of 44px buttons). */

import { useTheme } from '../lib/theme'
import type { ThemeMode } from '../lib/themeConfig'
import { Icon, type IconName } from './icons'

const OPTIONS: { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'auto', label: 'Auto', icon: 'auto' },
  { mode: 'light', label: 'Light', icon: 'sun' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
]

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { mode, description, setMode } = useTheme()
  const [head, ...rest] = description.split(' · ')

  return (
    <div className="grid gap-2">
      <div className="text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase" id={compact ? 'theme-label-m' : 'theme-label'}>
        Appearance
      </div>
      <div
        role="radiogroup"
        aria-labelledby={compact ? 'theme-label-m' : 'theme-label'}
        className={`grid grid-cols-3 gap-0.5 border border-border bg-surface-2 p-[3px] ${compact ? 'rounded-full' : 'rounded-[14px]'}`}
      >
        {OPTIONS.map((o) => {
          const checked = o.mode === mode
          return (
            <button
              key={o.mode}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => setMode(o.mode)}
              className={`flex items-center justify-center gap-1 px-1.5 py-1 font-semibold ${
                compact ? 'min-h-11 rounded-full text-sm' : 'min-h-12 flex-col gap-0.5 rounded-[11px] text-[0.8125rem]'
              } ${checked ? 'bg-surface text-fg shadow-[0_1px_3px_color-mix(in_srgb,var(--shadow-c)_25%,transparent)]' : 'text-fg-muted'}`}
            >
              <Icon name={o.icon} size={15} />
              {o.label}
            </button>
          )
        })}
      </div>
      <p className="m-0 text-sm text-fg-muted" aria-live="polite">
        <b className="font-semibold text-fg">{head}</b>
        {rest.length > 0 && ` · ${rest.join(' · ')}`}
      </p>
    </div>
  )
}
