import type { SleepSummary } from '../../lib/api'
import { formatDuration } from '../../lib/duration'

/** Stage order and colours (deep → light, awake last), as in the mockup. */
export const STAGES = [
  { key: 'DEEP', label: 'Deep', color: 'var(--st-deep)' },
  { key: 'REM', label: 'REM', color: 'var(--st-rem)' },
  { key: 'LIGHT', label: 'Light', color: 'var(--st-light)' },
  { key: 'AWAKE', label: 'Awake', color: 'var(--st-awake)' },
] as const

export function stageSummary(s: SleepSummary): string {
  const parts = STAGES.filter((st) => s.stage_minutes[st.key]).map((st) => `${st.label} ${formatDuration(s.stage_minutes[st.key])}`)
  return parts.length ? parts.join(', ') : 'No stage data'
}

/** Proportional stage bar (not in time order). Falls back to a plain sleep bar with no stages. */
export function StageBar({ session, height = 22 }: { session: SleepSummary; height?: number }) {
  const total = STAGES.reduce((n, st) => n + (session.stage_minutes[st.key] ?? 0), 0)
  return (
    <div
      role="img"
      aria-label={stageSummary(session)}
      className="flex overflow-hidden"
      style={{ height, borderRadius: height > 18 ? 7 : 5, gap: height > 18 ? 2 : 1, background: 'var(--surface)' }}
    >
      {total === 0 ? (
        <i className="block h-full w-full" style={{ background: 'var(--c-sleep)' }} />
      ) : (
        STAGES.map((st) => {
          const m = session.stage_minutes[st.key] ?? 0
          if (!m) return null
          return (
            <i
              key={st.key}
              className="block h-full"
              style={{ width: `${(m / total) * 100}%`, background: st.color }}
              title={`${st.label} ${formatDuration(m)}`}
            />
          )
        })
      )}
    </div>
  )
}

export function StageLegend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-fg-muted">
      {STAGES.map((st) => (
        <span key={st.key} className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: st.color }} />
          {st.label}
        </span>
      ))}
    </div>
  )
}
