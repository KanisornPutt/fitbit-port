/* Chart conventions for every Recharts chart (docs/backlog.md, "Charts
   share the same gaps"; design-system.md, "Redesign direction"):
   - x-axis day labels, y-axis with even ticks and a unit caption;
   - optional goal line (dashed ink), baseline line (dotted muted) and
     usual-range band, each labelled on the chart;
   - a legend when there is more than one series;
   - straight (default) or monotoneX lines with visible points, gaps break
     the line instead of being bridged;
   - animation 250ms, or off with prefers-reduced-motion;
   - colours only from the metric tokens (--c-sleep, --c-steps, --c-heart,
     --c-hrv, --c-mood) plus --main;
   - bounded size: aspect ~3:1, 160–300px tall.

   Use <TrendChart> for the common case. For a bespoke chart, build it from the
   helpers in lib/chart.ts (AXIS_TICK, GRID, tooltipProps, useChartAnimation,
   niceTicks, xTickFormatterFor, METRIC_COLOR) so it still looks the same. */

import type { ReactNode } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  usePlotArea,
  useYAxisScale,
} from 'recharts'
import { AXIS_TICK, GRID, METRIC_COLOR, type MetricKey, type XFormat, niceTicks, tooltipProps, useChartAnimation, xTickFormatterFor } from '../lib/chart'
import { formatNumber } from '../lib/format'
import { REF_GUTTER, REF_GUTTER_MIN_WIDTH, type RefLabel, RefLabels } from './RefLabels'
import { useElementWidth } from './sleep/useElementWidth'
import { LegendItem } from './ui'

export type ChartSeries = {
  /** Key in each data point. */
  key: string
  /** Human label (legend + tooltip). */
  label: string
  metric: MetricKey
  kind?: 'line' | 'bar'
}

export type ChartPoint = { date: string } & Record<string, number | string | null | undefined>

type RefLine = { value: number; label: string }

/** Option A labels inside a recharts chart: reads the plot area and y scale from the chart. */
function TrendRefLabels({ goal, baseline }: { goal?: RefLine; baseline?: RefLine }) {
  const plot = usePlotArea()
  const scale = useYAxisScale()
  if (!plot || !scale) return null
  const labels: RefLabel[] = []
  for (const [line, kind] of [
    [goal, 'goal'],
    [baseline, 'avg'],
  ] as const) {
    if (!line) continue
    const y = scale(line.value)
    if (typeof y !== 'number' || Number.isNaN(y)) continue
    labels.push({ y, ...splitRefLabel(line.label), kind })
  }
  return <RefLabels x={plot.x + plot.width} top={plot.y} bottom={plot.y + plot.height} labels={labels} />
}

/** "28-day avg 63" → name "28-day avg", value "63"; "pace 30/day · 210/week" → "pace", "30/day". */
export function splitRefLabel(label: string): { name: string; value: string } {
  const first = label.split(' · ')[0]
  const m = /^(.*?)\s+(\S*\d\S*)$/.exec(first)
  return m ? { name: m[1], value: m[2] } : { name: first, value: '' }
}

export function TrendChart({
  data,
  series,
  unit,
  ariaLabel,
  formatValue = (v) => formatNumber(v),
  formatTick,
  yTicks,
  yDomain,
  goal,
  baseline,
  band,
  xFormat,
  curve = 'linear',
  highlight,
  aspect = 3,
  minHeight = 160,
  maxHeight = 300,
  footer,
}: {
  data: ChartPoint[]
  series: ChartSeries[]
  /** Y-axis unit caption, e.g. "steps", "bpm", "hours". */
  unit: string
  /** Screen-reader summary of what the chart shows. */
  ariaLabel: string
  /** Formats y ticks and tooltip values (e.g. formatDuration for minutes). */
  formatValue?: (v: number) => string
  /** Y tick labels, if they should differ from formatValue (e.g. "8h" vs "7h 23m"). */
  formatTick?: (v: number) => string
  yTicks?: number[]
  yDomain?: [number, number]
  /** Dashed ink line, e.g. { value: 8000, label: 'goal 8,000' }. */
  goal?: RefLine
  /** Dotted muted line, e.g. { value: avg7, label: '7-day avg 7h 2m' }. */
  baseline?: RefLine
  /** Shaded range, e.g. a personal baseline { from: 55, to: 58, label: 'usual range' }. */
  band?: { from: number; to: number; label: string; metric?: MetricKey }
  xFormat?: XFormat
  curve?: 'linear' | 'monotoneX'
  /** Points to mark with the attention colour (e.g. anomaly nights). Words go in `footer` or a pill. */
  highlight?: (point: ChartPoint) => boolean
  aspect?: number
  minHeight?: number
  maxHeight?: number
  footer?: ReactNode
}) {
  const animation = useChartAnimation()
  const tickX = xTickFormatterFor(data.length, xFormat)

  const values: number[] = []
  for (const p of data) for (const s of series) if (typeof p[s.key] === 'number') values.push(p[s.key] as number)
  for (const extra of [goal?.value, baseline?.value, band?.from, band?.to]) if (extra !== undefined) values.push(extra)
  const hasBars = series.some((s) => s.kind === 'bar')
  const lo = values.length ? Math.min(...values, ...(hasBars ? [0] : [])) : 0
  const hi = values.length ? Math.max(...values) : 1
  const ticks = yTicks ?? niceTicks(lo, hi)
  const domain: [number, number] = yDomain ?? (ticks.length ? [ticks[0], ticks[ticks.length - 1]] : [lo, hi])

  // Option A (2026-12-14): goal and average are named at the right end of their lines when
  // the chart is wide enough; narrower, the legend names them.
  const [boxRef, boxWidth] = useElementWidth<HTMLDivElement>()
  const gutter = !!(goal || baseline) && boxWidth >= REF_GUTTER_MIN_WIDTH

  return (
    <figure className="m-0 min-w-0" role="group" aria-label={ariaLabel}>
      <div ref={boxRef} className="mb-1 text-xs text-fg-muted">{unit}</div>
      <ResponsiveContainer width="100%" aspect={aspect} minHeight={minHeight} maxHeight={maxHeight}>
        <ComposedChart data={data} margin={{ top: 22, right: gutter ? REF_GUTTER : 12, bottom: 0, left: 0 }} accessibilityLayer>
          <CartesianGrid {...GRID} />
          {band && (
            <ReferenceArea
              y1={band.from}
              y2={band.to}
              fill={METRIC_COLOR[band.metric ?? series[0]?.metric ?? 'main'].band}
              fillOpacity={1}
              ifOverflow="extendDomain"
              label={{ value: band.label, position: 'insideTopLeft', fontSize: 12, fill: 'var(--fg-muted)' }}
            />
          )}
          <XAxis
            dataKey="date"
            tickFormatter={tickX}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: 'var(--rule)' }}
            interval="preserveStartEnd"
            minTickGap={16}
            padding={hasBars ? undefined : { left: 8, right: 8 }}
          />
          <YAxis
            width={48}
            ticks={ticks}
            domain={domain}
            interval={0}
            tickFormatter={(v: number) => (formatTick ?? formatValue)(v)}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            allowDecimals
          />
          <Tooltip {...tooltipProps(formatValue)} />
          {series.map((s) =>
            s.kind === 'bar' ? (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={METRIC_COLOR[s.metric].fill}
                radius={[4, 4, 0, 0]}
                maxBarSize={40}
                {...animation}
              />
            ) : (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.label}
                type={curve}
                stroke={METRIC_COLOR[s.metric].text}
                strokeWidth={2}
                connectNulls={false}
                dot={(props: { cx?: number; cy?: number; payload?: ChartPoint; index?: number }) => {
                  const { cx: x, cy: y, payload, index } = props
                  if (x === undefined || y === undefined || payload?.[s.key] == null) return <g key={`d-${index}`} />
                  const flagged = highlight?.(payload) ?? false
                  return (
                    <circle
                      key={`d-${index}`}
                      cx={x}
                      cy={y}
                      r={flagged ? 4.5 : 3}
                      fill={flagged ? 'var(--attention-text)' : 'var(--surface)'}
                      stroke={flagged ? 'var(--attention-text)' : METRIC_COLOR[s.metric].text}
                      strokeWidth={1.5}
                    />
                  )
                }}
                activeDot={{ r: 5, fill: METRIC_COLOR[s.metric].text, stroke: 'var(--surface)' }}
                {...animation}
              />
            ),
          )}
          {baseline && (
            <ReferenceLine
              y={baseline.value}
              stroke="var(--fg-muted)"
              strokeWidth={1.5}
              strokeDasharray="2 3"
              ifOverflow="extendDomain"
            />
          )}
          {goal && (
            <ReferenceLine
              y={goal.value}
              stroke="var(--ink-text)"
              strokeWidth={2}
              strokeDasharray="6 4"
              ifOverflow="extendDomain"
            />
          )}
          {gutter && <TrendRefLabels goal={goal} baseline={baseline} />}
        </ComposedChart>
      </ResponsiveContainer>
      {/* Series, and the goal / average lines when the chart is too narrow to name them on the right. */}
      {(series.length > 1 || (!gutter && (goal || baseline))) && (
        <figcaption className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm" data-testid="chart-legend">
          {series.length > 1 && series.map((s) => (
            <LegendItem key={s.key} color={s.kind === 'bar' ? METRIC_COLOR[s.metric].fill : METRIC_COLOR[s.metric].text}>
              {s.label}
            </LegendItem>
          ))}
          {goal && !gutter && <LegendItem color="var(--ink-text)" kind="dashed">{goal.label}</LegendItem>}
          {baseline && !gutter && <LegendItem color="var(--fg-muted)" kind="dotted">{baseline.label}</LegendItem>}
        </figcaption>
      )}
      {footer && <div className="mt-2.5">{footer}</div>}
    </figure>
  )
}
