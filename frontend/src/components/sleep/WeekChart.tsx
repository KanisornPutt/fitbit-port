/* "The past seven nights": main sleep per night with naps stacked on top, an
   hours axis, weekday + date labels, a dashed 8h goal line and a dotted 7-day
   average. Unsynced nights are a dashed outline marked "not synced". Bespoke
   SVG (as in the mockup) because Recharts can't mark naps and gaps this way. */

import { REF_GUTTER, REF_GUTTER_MIN_WIDTH, RefLabels } from '../RefLabels'
import { formatDay, formatShortDate, formatWeekday } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { growProps, useInnerMotion } from '../../lib/motion'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { LegendItem } from '../ui'
import { STAGES } from './StageBar'
import { type Night, nightMinutes } from './sleepModel'
import { chartHeightFor, useElementWidth } from './useElementWidth'

const T = ({
  x,
  y,
  children,
  anchor = 'start',
  size = 12,
  color = 'var(--fg-muted)',
  weight = 400,
}: {
  x: number
  y: number
  children: React.ReactNode
  anchor?: 'start' | 'middle' | 'end'
  size?: number
  color?: string
  weight?: number
}) => (
  <text
    x={x}
    y={y}
    textAnchor={anchor}
    fontSize={size}
    fill={color}
    fontWeight={weight}
    stroke="var(--surface)"
    strokeWidth={4}
    strokeLinejoin="round"
    style={{ fontVariantNumeric: 'tabular-nums', paintOrder: 'stroke' }}
  >
    {children}
  </text>
)

export function WeekChart({
  dates,
  nights,
  goal,
  average,
}: {
  dates: string[]
  nights: Record<string, Night>
  goal: number
  average: number | null
}) {
  const [ref, w] = useElementWidth<HTMLDivElement>()
  const inner = useInnerMotion()
  const h = chartHeightFor(w)
  const small = w < 560
  const l = small ? 38 : 46
  // Option A: a strip on the right names the goal and average lines when there is room.
  const gutter = w >= REF_GUTTER_MIN_WIDTH
  const r = gutter ? REF_GUTTER : 12
  const t = small ? 26 : 32
  const b = small ? 42 : 48
  const iw = Math.max(0, w - l - r)
  const ih = Math.max(0, h - t - b)
  const totals = dates.map((d) => (nights[d] ? nightMinutes(nights[d].main) + nights[d].naps.reduce((n, s) => n + nightMinutes(s), 0) : 0))
  const maxHours = Math.max(10, Math.ceil(Math.max(...totals, goal) / 120) * 2)
  const max = maxHours * 60
  const Y = (m: number) => t + ih * (1 - m / max)
  const band = iw / Math.max(1, dates.length)
  const bw = Math.min(64, band * 0.58)
  const narrow = band < 62

  const [tipRef, tip] = useChartTip(
    dates.map((d, i) => {
      const night = nights[d]
      const cx = l + band * i + band / 2
      if (!night) return { anchor: barAnchor(cx, Y(120) - 22, Y(0), bw), content: { title: formatDay(d), rows: [{ value: 'Not synced' }] } }
      const rows = [{ label: 'Night asleep', value: formatDuration(nightMinutes(night.main)) }]
      for (const nap of night.naps) rows.push({ label: 'Nap', value: formatDuration(nightMinutes(nap)) })
      for (const st of STAGES) {
        const m = night.main.stage_minutes?.[st.key]
        if (m) rows.push({ label: st.label, value: formatDuration(m) })
      }
      return { anchor: barAnchor(cx, Y(totals[i]) - 22, Y(0), bw), content: { title: formatDay(d), rows } }
    }),
  )

  const summary = dates
    .map((d) => (nights[d] ? `${formatDay(d)} ${formatDuration(nightMinutes(nights[d].main))} asleep${nights[d].naps.length ? ' plus nap' : ''}` : `${formatDay(d)} not synced`))
    .join('; ')

  return (
    <figure className="m-0 min-w-0">
      <div ref={tipRef} className="relative">
      <div ref={ref} className="w-full [contain:inline-size]">
        {w > 0 && (
          <svg
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            role="group"
            aria-label={`Hours asleep for each of the past seven nights, with an ${formatDuration(goal)} goal line. ${summary}.`}
            className="block"
          >
            {tip.active !== null && <rect x={l + band * tip.active} y={t} width={band} height={ih} fill="var(--surface-2)" />}
            {Array.from({ length: maxHours / 2 + 1 }, (_, i) => i * 2).map((hh) => (
              <g key={hh}>
                <line x1={l} x2={w - r} y1={Y(hh * 60)} y2={Y(hh * 60)} stroke={hh ? 'var(--border)' : 'var(--rule)'} />
                <T x={l - 8} y={Y(hh * 60) + 4} anchor="end" size={12}>
                  {hh}h
                </T>
              </g>
            ))}
            <T x={l - 8} y={t - 14} anchor="end">
              hours
            </T>

            {dates.map((d, i) => {
              const cx = l + band * i + band / 2
              const night = nights[d]
              const labels = (
                <>
                  <T x={cx} y={h - b + 20} anchor="middle" size={13} color="var(--fg)" weight={600}>
                    {formatWeekday(d)}
                  </T>
                  <T x={cx} y={h - b + 37} anchor="middle">
                    {narrow ? Number(d.slice(-2)) : formatShortDate(d)}
                  </T>
                </>
              )
              if (!night) {
                return (
                  <g key={d}>
                    {labels}
                    <rect x={cx - bw / 2} y={Y(120)} width={bw} height={Y(0) - Y(120)} rx={5} fill="none" stroke="var(--fg-muted)" strokeDasharray="4 3" />
                    {narrow ? (
                      <T x={cx} y={Y(120) - 6} anchor="middle" size={13}>
                        —
                      </T>
                    ) : (
                      <>
                        <T x={cx} y={Y(120) - 20} anchor="middle">
                          not
                        </T>
                        <T x={cx} y={Y(120) - 6} anchor="middle">
                          synced
                        </T>
                      </>
                    )}
                  </g>
                )
              }
              const sessions = [night.main, ...night.naps]
              let base = 0
              const grow = growProps(inner, i, 'y')
              const rects = sessions.map((s, j) => {
                const y0 = Y(base)
                const y1 = Y(base + nightMinutes(s))
                base += nightMinutes(s)
                return (
                  <g key={s.id}>
                    <rect
                      {...grow}
                      x={cx - bw / 2}
                      y={y1}
                      width={bw}
                      height={Math.max(0, y0 - y1)}
                      rx={j ? 3 : 5}
                      fill={j ? 'var(--sleep-nap)' : 'var(--c-sleep)'}
                      stroke={j ? 'var(--c-sleep-text)' : undefined}
                      strokeWidth={j ? 1.5 : undefined}
                    />
                  </g>
                )
              })
              return (
                <g key={d}>
                  {labels}
                  {rects}
                </g>
              )
            })}

            <line x1={l} x2={w - r} y1={Y(goal)} y2={Y(goal)} stroke="var(--ink-text)" strokeWidth={2} strokeDasharray="6 4" />
            {average !== null && (
              <>
                <line x1={l} x2={w - r} y1={Y(average)} y2={Y(average)} stroke="var(--fg-muted)" strokeWidth={1.5} strokeDasharray="2 3" />
              </>
            )}
            {gutter && (
              <RefLabels
                x={w - r}
                top={t}
                bottom={t + ih}
                labels={[
                  { y: Y(goal), name: 'goal', value: formatDuration(goal), kind: 'goal' },
                  ...(average !== null ? [{ y: Y(average), name: '7-day avg', value: formatDuration(average), kind: 'avg' as const }] : []),
                ]}
              />
            )}
            {/* Each night's value and nap tags, drawn after the goal and average lines so a line never runs
                through it (the halo in T masks the line behind the text). */}
            {dates.map((d, i) => {
              const night = nights[d]
              if (!night) return null
              const cx = l + band * i + band / 2
              const mainMin = nightMinutes(night.main)
              const met = mainMin >= goal
              // Each nap's "nap" tag, at the middle of its block, also over the lines.
              let top = mainMin
              const naps = narrow
                ? []
                : night.naps.map((nap) => {
                    const y = Y(top + nightMinutes(nap) / 2)
                    top += nightMinutes(nap)
                    return (
                      <g key={nap.id}>
                        <line x1={cx + bw / 2} x2={cx + bw / 2 + 6} y1={y} y2={y} stroke="var(--ink-text)" />
                        <T x={cx + bw / 2 + 8} y={y + 4} size={12} color="var(--ink-text)" weight={700}>
                          nap
                        </T>
                      </g>
                    )
                  })
              return (
                <g key={d}>
                  {naps}
                  {(met || !narrow) && (
                    <T x={cx} y={Y(totals[i]) - 8} anchor="middle" size={13} color={met ? 'var(--good-text)' : 'var(--fg)'} weight={700}>
                      {met ? (narrow ? '✓' : '✓ ') : ''}
                      {narrow ? '' : formatDuration(mainMin)}
                    </T>
                  )}
                </g>
              )
            })}
            {dates.map((d, i) => (
              <rect key={d} x={l + band * i} y={t} width={band} height={ih} fill="transparent" className="outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ink-text" {...tip.bind(i)} />
            ))}
          </svg>
        )}
      </div>
      {tip.node}
      </div>
      <figcaption className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-fg-muted">
        <LegendItem color="var(--c-sleep)">Night sleep</LegendItem>
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px] border-[1.5px] border-sleep-text bg-sleep-nap" />
          Nap
        </span>
        {!gutter && (
          <LegendItem color="var(--ink-text)" kind="dashed">
            {formatDuration(goal)} goal
          </LegendItem>
        )}
        {!gutter && average !== null && (
          <LegendItem color="var(--fg-muted)" kind="dotted">
            7-day average {formatDuration(average)}
          </LegendItem>
        )}
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px] border border-dashed border-fg-muted" />
          Not synced
        </span>
      </figcaption>
    </figure>
  )
}
