/* Weekly mood: five named levels on the y-axis, each logged day a face.
   Built from the app's chart helpers (lib/chart.ts) so it matches the other
   charts. */

import { useEffect, useRef, useState } from 'react'
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { JournalEntry, JournalOptions } from '../../lib/api'
import { AXIS_TICK, GRID, tooltipProps, useChartAnimation } from '../../lib/chart'
import { formatDay, formatWeekday, parseDateKey } from '../../lib/dates'
import { MOOD_COLOR, MoodFaceShape } from '../checkin/MoodFace'
import { moodLabel } from '../checkin/logic'

const LEVELS = [1, 2, 3, 4, 5]

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

export function WeekChart({
  weekKeys,
  entries,
  options,
  todayKey,
  selectedDate,
}: {
  weekKeys: string[]
  entries: Record<string, JournalEntry | undefined>
  options: JournalOptions | null
  todayKey: string
  selectedDate: string | null
}) {
  const animation = useChartAnimation()
  const [ref, width] = useWidth<HTMLDivElement>()
  const narrow = width < 520
  const face = narrow ? 20 : 28
  const data = weekKeys.map((date) => ({ date, value: entries[date]?.felt_rating ?? null }))
  const todayLogged = !!entries[todayKey]
  const summary = weekKeys
    .map((k) => `${formatDay(k)}: ${entries[k] ? moodLabel(options, entries[k]!.felt_rating) : 'not logged'}`)
    .join('; ')

  return (
    <figure ref={ref} className="m-0 min-w-0" role="group" aria-label={`Weekly mood, ${summary}`}>
      <ResponsiveContainer width="100%" aspect={narrow ? 2.1 : 2.4} minHeight={narrow ? 140 : 220} maxHeight={320}>
        <ComposedChart data={data} margin={{ top: 18, right: 14, bottom: 4, left: 0 }} accessibilityLayer>
          <CartesianGrid {...GRID} />
          <XAxis
            dataKey="date"
            tick={(p: { x: string | number; y: string | number; payload: { value: unknown } }) => {
              const key = String(p.payload.value)
              const isToday = key === todayKey
              const day = parseDateKey(key)
              const wd = formatWeekday(key)
              return (
                <g transform={`translate(${p.x},${p.y})`}>
                  <text y={14} textAnchor="middle" fontSize={12} fontWeight={isToday ? 800 : 500} fill="var(--fg)">
                    {narrow ? wd.slice(0, 2) : isToday ? 'Today' : wd}
                  </text>
                  {isToday && <rect x={-12} y={20} width={24} height={20} rx={10} fill="var(--ink-text)" />}
                  <text y={34} textAnchor="middle" fontSize={12} fontWeight={isToday ? 800 : 400} fill={isToday ? 'var(--surface)' : 'var(--fg-muted)'}>
                    {day.getDate()}
                  </text>
                </g>
              )
            }}
            height={44}
            tickLine={false}
            axisLine={{ stroke: 'var(--rule)' }}
            interval={0}
            padding={{ left: 22, right: 22 }}
          />
          <YAxis
            width={narrow ? 112 : 136}
            ticks={LEVELS}
            domain={[0.5, 5.5]}
            interval={0}
            tick={(p: { x: string | number; y: string | number; payload: { value: unknown } }) => (
              <text x={Number(p.x) - 4} y={Number(p.y)} dy={4} textAnchor="end" fontSize={AXIS_TICK.fontSize} fill={AXIS_TICK.fill}>
                {moodLabel(options, Number(p.payload.value))}
              </text>
            )}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip {...tooltipProps((v) => moodLabel(options, v))} />
          <ReferenceLine y={3} stroke="var(--rule)" strokeDasharray="4 4" />
          {!todayLogged && <ReferenceLine x={todayKey} stroke="var(--main-tint)" strokeWidth={face + 16} ifOverflow="visible" />}
          <Line
            dataKey="value"
            name="Mood"
            type="linear"
            stroke="var(--rule-strong)"
            strokeWidth={2}
            connectNulls={false}
            activeDot={false}
            {...animation}
            dot={(p: { cx?: number; cy?: number; payload?: { date: string; value: number | null }; index?: number }) => {
              const { cx, cy, payload, index } = p
              if (cx === undefined || cy === undefined || !payload || payload.value === null) return <g key={`d-${index}`} />
              return (
                <g key={`d-${index}`}>
                  {payload.date === selectedDate && <circle cx={cx} cy={cy} r={face / 2 + 5} fill="none" stroke="var(--ink-text)" strokeWidth={2.5} />}
                  <circle cx={cx} cy={cy} r={face / 2 + 1} fill="var(--surface)" />
                  <svg x={cx - face / 2} y={cy - face / 2} width={face} height={face} viewBox="0 0 48 48" style={{ color: MOOD_COLOR[payload.value] }}>
                    <MoodFaceShape level={payload.value} strokeWidth={3} />
                  </svg>
                </g>
              )
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  )
}
