/* Today's short week chart (0.13, "Compact"): 7 day bars in one colour, a dashed reference line
   (Steps: the goal; Heart load: your usual day), today's bar hatched. No y-axis and no legend:
   the tooltip gives each day's value, the line carries its own label. Shared by Steps and Heart load. */

import { useId } from 'react'
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AXIS_TICK, tooltipProps, useChartAnimation } from '../../lib/chart'
import { formatWeekday } from '../../lib/dates'

export type CompactDay = { date: string; value: number | null }

export function CompactWeekBars({
  days,
  today,
  color,
  line,
  lineLabel,
  name,
  label,
  format,
}: {
  days: CompactDay[]
  today: string
  color: string
  line: number | null
  lineLabel: string
  name: string
  label: string
  format: (v: number) => string
}) {
  const animation = useChartAnimation()
  const hatch = `cwb-${useId().replace(/:/g, '')}`
  const top = Math.max(line ?? 0, ...days.map((d) => d.value ?? 0)) * 1.18 || 1
  return (
    <figure className="m-0 min-w-0" role="group" aria-label={label}>
      <ResponsiveContainer width="100%" height={104}>
        <BarChart data={days} margin={{ top: 16, right: 4, bottom: 0, left: 4 }} accessibilityLayer>
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={`color-mix(in srgb, ${color} 22%, transparent)`} />
              <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="2" />
            </pattern>
          </defs>
          <XAxis
            dataKey="date"
            tickFormatter={(d: string) => (d === today ? 'Today' : formatWeekday(d))}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: 'var(--rule)' }}
            interval={0}
          />
          <YAxis hide domain={[0, top]} />
          <Tooltip {...tooltipProps(format)} />
          <Bar dataKey="value" name={name} radius={[4, 4, 0, 0]} maxBarSize={28} {...animation}>
            {days.map((d) => (
              <Cell
                key={d.date}
                fill={d.date === today ? `url(#${hatch})` : color}
                stroke={d.date === today ? color : undefined}
                strokeWidth={d.date === today ? 1.5 : 0}
              />
            ))}
          </Bar>
          {line !== null && line > 0 && (
            <ReferenceLine
              y={line}
              stroke="var(--ink-text)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              label={{ value: lineLabel, position: 'insideTopRight', fontSize: 12, fill: 'var(--ink-text)', fontWeight: 700, stroke: 'var(--surface)', strokeWidth: 4, paintOrder: 'stroke', strokeLinejoin: 'round' }}
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </figure>
  )
}
