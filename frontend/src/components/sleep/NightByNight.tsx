/* "Night by night": the last nights as rows on one shared clock axis, each
   night's stage segments as coloured blocks. Clicking (or Enter/Space on) a
   row selects that night, the same selection the calendar uses. */

import type { KeyboardEvent } from 'react'
import { formatDay, parseDateKey } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { growProps, useInnerMotion } from '../../lib/motion'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { Card, CardHead } from '../ui'
import { STAGES, StageLegend } from './StageBar'
import { type Night, nightMinutes } from './sleepModel'
import { TIMELINE_ROWS, hourLabel, hourTicks, placeSegments, rowIndex } from './timeline'
import { useElementWidth } from './useElementWidth'

const ROW_H = 44 // whole row is the tap target: 44px minimum
const BAR_H = 24 // the night's blocks, centred in the row
const PAD_L = 104
const PAD_R = 10
const TOP = 4
const AXIS = 22
const MIN_W = 560

function dayLabel(date: string): string {
  const d = parseDateKey(date)
  return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`
}

export function NightByNight({
  dates,
  nights,
  selected,
  onSelect,
}: {
  /** Oldest first, as `windowDates` returns them; shown newest first. */
  dates: string[]
  nights: Record<string, Night>
  selected: string | null
  onSelect: (date: string) => void
}) {
  const [ref, measured] = useElementWidth<HTMLDivElement>()
  const inner = useInnerMotion()
  const rows = [...dates].reverse().map((date) => {
    const n = nights[date]
    return { date, night: n, placed: n ? placeSegments(n.main.segments ?? [], n.date) : [] }
  })
  const all = rows.flatMap((r) => r.placed)
  const W = Math.max(MIN_W, measured || 720)
  const H = TOP + ROW_H * rows.length + AXIS

  let axis: { x0: number; x1: number } | null = null
  if (all.length) {
    axis = {
      x0: Math.floor(Math.min(...all.map((s) => s.a)) / 60) * 60,
      x1: Math.ceil(Math.max(...all.map((s) => s.b)) / 60) * 60,
    }
  }
  const X = (v: number) => (axis ? PAD_L + ((v - axis.x0) / (axis.x1 - axis.x0)) * (W - PAD_L - PAD_R) : PAD_L)

  const [tipRef, tip] = useChartTip(
    rows.map((r, i) => {
      const y0 = TOP + i * ROW_H
      const asleep = r.night ? nightMinutes(r.night.main) : null
      const stageRows = r.night
        ? STAGES.flatMap((st) => {
            const m = r.night.main.stage_minutes?.[st.key]
            return m ? [{ label: st.label, value: formatDuration(m) }] : []
          })
        : []
      return {
        anchor: { ...barAnchor(Math.min(W / 2, PAD_L + 90), y0 + (ROW_H - BAR_H) / 2, y0 + ROW_H, 0), flipBelow: true },
        content: {
          title: formatDay(r.date),
          rows: asleep === null ? [{ value: 'No sleep recorded' }] : [{ label: 'Asleep', value: formatDuration(asleep) }, ...stageRows],
        },
      }
    }),
  )

  // Enter/Space select the night; the arrow keys (from the tooltip hook) move between rows.
  const keyHandler = (date: string, i: number) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(date)
    } else {
      tip.bind(i).onKeyDown(e)
    }
  }

  return (
    <Card as="article" aria-labelledby="nbn-h" className="mt-6">
      <CardHead id="nbn-h" title="Night by night" aside="when each stage happened, on one clock" />
      {!axis ? (
        <p className="m-0 text-fg-muted">No stage data for these nights yet.</p>
      ) : (
        <>
          <div ref={ref} className="overflow-x-auto">
            <div ref={tipRef} className="relative" style={{ width: W }}>
            <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label="Sleep stages for each of the past nights on one clock" className="block max-w-none">
              {hourTicks(axis.x0, axis.x1, W - PAD_L - PAD_R).map((t) => (
                <g key={t} aria-hidden="true">
                  <line x1={X(t)} x2={X(t)} y1={TOP} y2={H - AXIS} style={{ stroke: 'var(--border)' }} />
                  <text x={X(t)} y={H - 6} fontSize="12" textAnchor="middle" style={{ fill: 'var(--fg-muted)' }}>
                    {hourLabel(t)}
                  </text>
                </g>
              ))}
              {rows.map((r, i) => {
                const y0 = TOP + i * ROW_H
                const isSel = r.date === selected
                const asleep = r.night ? nightMinutes(r.night.main) : null
                return (
                  <g
                    key={r.date}
                    {...tip.bind(i)}
                    role="button"
                    aria-pressed={isSel}
                    aria-label={`${formatDay(r.date)}${asleep !== null ? `, ${formatDuration(asleep)} asleep` : ', no sleep recorded'}`}
                    className="cursor-pointer outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ink-text"
                    onClick={() => {
                      tip.bind(i).onClick()
                      onSelect(r.date)
                    }}
                    onKeyDown={keyHandler(r.date, i)}
                  >
                    <rect x={0} y={y0} width={W} height={ROW_H} rx="6" style={{ fill: isSel ? 'var(--surface-2)' : 'transparent' }} />
                    <text x={6} y={y0 + ROW_H / 2 + 4} fontSize="12.5" fontWeight={isSel ? 700 : 400} style={{ fill: 'var(--fg)' }}>
                      {dayLabel(r.date)}
                    </text>
                    <text x={PAD_L - 8} y={y0 + ROW_H / 2 + 4} fontSize="12" textAnchor="end" style={{ fill: 'var(--fg-muted)' }}>
                      {asleep !== null ? formatDuration(asleep) : '—'}
                    </text>
                    <g {...growProps(inner, i, 'x')}>
                    {r.placed.map((s, j) => (
                      <rect
                        key={j}
                        data-stage={s.stage}
                        x={X(s.a)}
                        y={y0 + (ROW_H - BAR_H) / 2}
                        width={Math.max(1, X(s.b) - X(s.a) - 0.4)}
                        height={BAR_H}
                        rx="2"
                        style={{ fill: TIMELINE_ROWS[rowIndex(s.stage)].color }}
                      />
                    ))}
                    </g>
                  </g>
                )
              })}
            </svg>
            {tip.node}
            </div>
          </div>
          <div className="mt-3">
            <StageLegend />
          </div>
        </>
      )}
    </Card>
  )
}
