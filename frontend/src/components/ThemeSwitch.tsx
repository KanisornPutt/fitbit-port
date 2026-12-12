/* Auto · Light · Dark segmented switch (design-system.md, "Theme"). States the
   current mode in words, e.g. "Auto · light until 7:00 PM". `compact` is the
   phone variant (one row of 44px buttons). Under it, Auto's two switch times
   (R11-12); they are dimmed while Light or Dark is chosen. */

import { useId, useState } from 'react'
import { useTheme } from '../lib/theme'
import { type ThemeMode, formatClock, parseClock } from '../lib/themeConfig'
import { Icon, type IconName } from './icons'
import { WhyDisabled } from './ui'

const OPTIONS: { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'auto', label: 'Auto', icon: 'auto' },
  { mode: 'light', label: 'Light', icon: 'sun' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
]

const NOT_AUTO_REASON = 'These times are for Auto. Choose Auto to use them.'

function AutoTimes() {
  const { mode, schedule, setSchedule } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  const why = mode === 'auto' ? null : NOT_AUTO_REASON

  const row = (key: 'dark' | 'light', label: string) => {
    const inputId = `${id}-${key}`
    return (
      <div className={`flex items-center justify-between gap-4 py-0.5 ${why ? 'text-fg-muted' : ''}`}>
        <label htmlFor={inputId} className="flex min-h-11 items-center font-semibold">
          {label}
        </label>
        <WhyDisabled reason={why} align="end" wrapperClassName="inline-flex" dim={false}>
          <div className={`inline-flex ${why ? 'opacity-60' : ''}`}>
            <input
              id={inputId}
              type="time"
              step={60}
              value={formatClock(schedule[key])}
              readOnly={!!why}
              aria-disabled={!!why || undefined}
              onChange={(e) => {
                if (why) return
                const minute = parseClock(e.target.value)
                if (minute === null) return
                const next = { ...schedule, [key]: minute }
                if (next.dark === next.light) {
                  setError('Dark and light need different times. The time is back to what it was.')
                  return
                }
                setError(null)
                setSchedule(next)
              }}
              className={`min-h-11 rounded-[10px] border border-border bg-surface px-3 text-fg ${why ? 'cursor-not-allowed' : ''}`}
            />
          </div>
        </WhyDisabled>
      </div>
    )
  }

  return (
    <div className="grid">
      {row('dark', 'Switch to dark mode at')}
      {row('light', 'Switch to light mode at')}
      <p role="alert" className="m-0 mt-1 text-sm font-semibold text-warn-text empty:hidden">
        {error}
      </p>
    </div>
  )
}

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
      {!compact && <AutoTimes />}
    </div>
  )
}
