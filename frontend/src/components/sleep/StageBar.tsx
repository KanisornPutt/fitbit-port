import type { SleepSummary } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { growProps, useInnerMotion } from '../../lib/motion'
import { useChartTip } from '../ChartTooltip'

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
  const inner = useInnerMotion()
  const [tipRef, tip] = useChartTip([
    {
      anchor: { x: 0, top: 0, bottom: height, halfW: 0, flipBelow: true, centered: true },
      content: {
        title: formatDay(session.night_date),
        rows: total === 0 ? [{ label: 'Asleep', value: formatDuration(session.duration_minutes) }] : STAGES.filter((st) => session.stage_minutes[st.key]).map((st) => ({ label: st.label, value: formatDuration(session.stage_minutes[st.key]) })),
      },
    },
  ])
  return (
    <div ref={tipRef} className="relative">
    <div
      {...tip.bind(0)}
      aria-label={stageSummary(session)}
      className="flex overflow-hidden outline-offset-2 focus-visible:outline-2 focus-visible:outline-ink-text"
      style={{ height, borderRadius: height > 18 ? 7 : 5, gap: height > 18 ? 2 : 1, background: 'var(--surface)' }}
    >
      {total === 0 ? (
        <i className={`block h-full w-full ${growProps(inner, 0, 'x').className ?? ''}`} style={{ background: 'var(--c-sleep)', ...growProps(inner, 0, 'x').style }} />
      ) : (
        STAGES.map((st, i) => {
          const m = session.stage_minutes[st.key] ?? 0
          if (!m) return null
          const grow = growProps(inner, i, 'x')
          return (
            <i
              key={st.key}
              className={`block h-full ${grow.className ?? ''}`}
              style={{ width: `${(m / total) * 100}%`, background: st.color, ...grow.style }}
            />
          )
        })
      )}
    </div>
    {tip.node}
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
