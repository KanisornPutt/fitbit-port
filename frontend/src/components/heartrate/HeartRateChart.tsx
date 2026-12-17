/* The main chart of the "Heart rate through the day" card (0.13, mockup option B + overview):
   a soft area and line in the heart colour, with the day's context behind it (sleep, naps,
   workouts, dips, quietest stretch). Plain SVG, colours from CSS variables only.
   Drag zooms; an hour label zooms to that hour; double-click resets; the chart is focusable
   (+ / − zoom around the middle, ← → pan). */

import { useEffect, useId, useRef, useState } from 'react'
import { drawProps, useInnerMotion } from '../../lib/motion'
import { ChartTooltip } from '../ChartTooltip'
import {
  type Bar,
  type Bucket,
  type DayModel,
  type Layers,
  axisLabel,
  axisStep,
  CHART_PAD_B,
  CHART_PAD_T,
  clockMin,
  gapFor,
  lineSegments,
  barText,
  padsFor,
  rangeText,
  zoneColor,
} from './hrModel'

const px = (n: number) => Math.round(n * 10) / 10

export function HeartRateChart({
  m,
  bs,
  t0,
  t1,
  step,
  layers,
  width,
  phone,
  summary,
  zoomed,
  zonesOn,
  workoutView,
  bars,
  onBar,
  onZoom,
  onKeyZoom,
  onReset,
}: {
  m: DayModel
  bs: Bucket[]
  t0: number
  t1: number
  step: number
  layers: Layers
  width: number
  phone: boolean
  summary: string
  zoomed: boolean
  /** Zones 1-5 drawn behind the line, which then turns ink (D-A5). */
  zonesOn: boolean
  /** The view is exactly one workout: zone 5's start fits in the scale. */
  workoutView: boolean
  /** Workout, nap and sleep bars on the top strip: click or Enter zooms to one (D-A2). */
  bars: Bar[]
  onBar: (b: Bar) => void
  /** A new zoom (drag, or an hour label). */
  onZoom: (a: number, b: number) => void
  onKeyZoom: (key: 'in' | 'out' | 'left' | 'right') => void
  onReset: () => void
}) {
  const inner = useInnerMotion()
  // drawProps may carry its own `style` (the delay); merge it so the line keeps its stroke.
  const draw = drawProps(inner)
  const gradId = `hr-area-${useId().replace(/:/g, '')}`
  const box = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [hoverBar, setHoverBar] = useState<number | null>(null)
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null)
  const dragFrom = useRef<number | null>(null)

  const H = phone ? 220 : 260
  const { padL, padR } = padsFor(phone)
  const padT = CHART_PAD_T
  const padB = CHART_PAD_B
  const plotW = Math.max(1, width - padL - padR)
  const plotH = H - padT - padB

  // Vertical scale from what is drawn (the resting line counts, so it is never off the chart).
  const vals = bs.map((b) => b.a)
  if (m.rhr !== null) vals.push(m.rhr)
  const zb = zonesOn ? m.zones?.bounds : undefined
  if (zb && vals.length) {
    // Room for the zones that matter: zone 3 always, zone 5's start with a little above it.
    vals.push(zb[2][0])
    if (workoutView) vals.push(zb[4][0] + 6)
  }
  const all = vals.length ? vals : m.mins.map((x) => x.a).concat(60, 90)
  const y0 = Math.floor((Math.min(...all) - 4) / 10) * 10
  const y1 = Math.ceil((Math.max(...all) + 4) / 10) * 10
  const X = (t: number) => padL + ((t - t0) / (t1 - t0 || 1)) * plotW
  const Y = (v: number) => padT + (1 - (v - y0) / (y1 - y0 || 1)) * plotH
  const ticks: number[] = []
  const ystep = y1 - y0 > 80 ? 20 : 10
  for (let v = y0; v <= y1; v += ystep) ticks.push(v)

  const segs = lineSegments(bs, step)
  const hstep = axisStep(t1 - t0)
  const labels: number[] = []
  for (let t = Math.ceil(t0 / hstep) * hstep; t <= t1; t += hstep) labels.push(t)

  const toT = (e: React.PointerEvent | React.MouseEvent): number => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = r.width > 0 ? ((e.clientX - r.left) * width) / r.width : e.clientX
    return Math.min(t1, Math.max(t0, t0 + ((x - padL) / plotW) * (t1 - t0)))
  }

  function nearest(t: number): number | null {
    if (!bs.length) return null
    let best = 0
    bs.forEach((b, i) => {
      if (Math.abs(b.t - t) < Math.abs(bs[best].t - t)) best = i
    })
    return Math.abs(bs[best].t - t) > gapFor(step) ? null : best
  }

  function onDown(e: React.PointerEvent<SVGSVGElement>) {
    const t = toT(e)
    dragFrom.current = t
    setDrag({ a: t, b: t })
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const t = toT(e)
    if (dragFrom.current !== null) {
      setDrag({ a: dragFrom.current, b: t })
      setHover(null)
      return
    }
    setHover(nearest(t))
  }
  function onUp(e: React.PointerEvent<SVGSVGElement>) {
    const from = dragFrom.current
    if (from === null) return
    dragFrom.current = null
    setDrag(null)
    const t = toT(e)
    const a = Math.min(from, t)
    const b = Math.max(from, t)
    if (b - a >= 5) {
      onZoom(a, b)
      setHover(null)
    } else {
      // A tap: show that slot (the only way to read a value on a touch screen).
      setHover(nearest(t))
    }
  }

  // A tap anywhere outside the chart, or Escape, hides the tooltip.
  useEffect(() => {
    if (hover === null) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setHover(null)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setHover(null)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [hover])

  function onKey(e: React.KeyboardEvent) {
    const k = e.key
    const act = k === '+' || k === '=' ? 'in' : k === '-' || k === '_' ? 'out' : k === 'ArrowLeft' ? 'left' : k === 'ArrowRight' ? 'right' : null
    if (!act) return
    e.preventDefault()
    onKeyZoom(act)
  }

  const tip = hover === null ? null : bs[hover]
  const bandH = plotH
  const lineColor = zonesOn ? 'var(--fg)' : 'var(--c-heart)'
  const vis = (a: number, b: number): [number, number] | null => {
    const lo = Math.max(a, t0)
    const hi = Math.min(b, t1)
    return hi > lo ? [lo, hi] : null
  }

  return (
    <div
      ref={box}
      className="relative touch-pan-y select-none rounded-[10px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-main"
      tabIndex={0}
      role="group"
      aria-label="Heart rate chart. Plus and minus zoom, left and right arrows move."
      data-testid="hr-chart"
      onKeyDown={onKey}
    >
      <svg
        viewBox={`0 0 ${width} ${H}`}
        width={width}
        height={H}
        role="img"
        aria-label={summary}
        className="block max-w-full cursor-crosshair overflow-visible"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          dragFrom.current = null
          setDrag(null)
        }}
        onPointerLeave={(e) => {
          if (dragFrom.current === null && e.pointerType !== 'touch') setHover(null)
        }}
        onDoubleClick={onReset}
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={{ stopColor: lineColor, stopOpacity: zonesOn ? 0.16 : 0.28 }} />
            <stop offset="1" style={{ stopColor: lineColor, stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <g aria-hidden="true">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={width - padR} y1={Y(v)} y2={Y(v)} strokeWidth="1" style={{ stroke: 'var(--border)' }} />
              <text x={padL - 6} y={Y(v) + 4} fontSize="11" textAnchor="end" style={{ fill: 'var(--fg-muted)' }}>
                {v}
              </text>
            </g>
          ))}
          {zb &&
            zb.map((q, k) => {
              const top = k < 4 ? zb[k + 1][0] : y1 // zone 5 takes everything at or above its lower bound
              const hiV = Math.min(top, y1)
              const loV = Math.max(q[0], y0)
              if (q[0] >= y1 || hiV <= loV) return null
              const midY = (Y(hiV) + Y(loV)) / 2
              return (
                <g key={`z${k}`} data-testid={`hr-zone-${k + 1}`}>
                  <rect x={padL} y={Y(hiV)} width={plotW} height={Y(loV) - Y(hiV)} style={{ fill: zoneColor(k + 1), fillOpacity: 'var(--zone-band-opacity)' }} />
                  <text
                    x={phone ? width - padR - 4 : width - padR + 6}
                    y={midY + 4}
                    fontSize="11"
                    fontWeight="600"
                    textAnchor={phone ? 'end' : 'start'}
                    data-testid={`hr-zone-label-${k + 1}`}
                    style={{ fill: phone ? 'var(--fg)' : 'var(--fg-muted)' }}
                  >
                    {`Z${k + 1}`}
                  </text>
                </g>
              )
            })}
          {m.sleep.map((s, i) => {
            const k = s.kind === 'nap' ? 'nap' : 'sleep'
            const v = layers[k] && vis(s.s, s.e)
            if (!v) return null
            return (
              <g key={`s${i}`} data-testid={`hr-${k}`}>
                <rect x={X(v[0])} y={padT} width={X(v[1]) - X(v[0])} height={bandH} style={{ fill: k === 'nap' ? 'var(--band-nap)' : 'var(--band-sleep)' }} />
                {X(v[1]) - X(v[0]) > 46 && (
                  <text x={X(v[0]) + 6} y={padT + 14} fontSize="11" style={{ fill: 'var(--fg-muted)' }}>
                    {k === 'nap' ? 'Nap' : 'Asleep'}
                  </text>
                )}
              </g>
            )
          })}
          {layers.work &&
            !zonesOn &&
            m.workouts.map((w, i) => {
              const v = vis(w.s, w.e)
              if (!v) return null
              return (
                <g key={`w${i}`} data-testid="hr-workout">
                  <rect x={X(v[0])} y={padT} width={Math.max(2, X(v[1]) - X(v[0]), 3)} height={bandH} style={{ fill: 'var(--band-work)' }} />
                </g>
              )
            })}
          {layers.dip &&
            m.dips.map((d, i) => {
              const v = vis(d.s, d.e)
              if (!v) return null
              return (
                <g key={`d${i}`} data-testid="hr-dip">
                  <rect x={X(v[0])} y={padT} width={X(v[1]) - X(v[0])} height={bandH} style={{ fill: 'var(--band-quiet)' }} />
                  <line x1={X(v[0])} x2={X(v[1])} y1={Y(d.around)} y2={Y(d.around)} strokeWidth="1.5" strokeDasharray="3 3" style={{ stroke: 'var(--c-hrv)' }} />
                  <text x={(X(v[0]) + X(v[1])) / 2} y={H - padB - 6} fontSize="11" fontWeight="600" textAnchor="middle" style={{ fill: 'var(--c-hrv-text)' }}>
                    {`−${Math.round(d.drop)}`}
                  </text>
                </g>
              )
            })}
          {layers.quiet &&
            m.quiet &&
            (() => {
              const v = vis(m.quiet.s, m.quiet.e)
              if (!v) return null
              return (
                <rect
                  data-testid="hr-quiet"
                  x={X(v[0])}
                  y={padT + 1}
                  width={X(v[1]) - X(v[0])}
                  height={bandH - 2}
                  rx="4"
                  fill="none"
                  strokeWidth="1.5"
                  strokeDasharray="5 3"
                  style={{ stroke: 'var(--c-hrv)' }}
                />
              )
            })()}
        </g>
        {segs.map((sg, i) => (
          <g key={i}>
            <path
              d={`M${sg.map((b) => `${px(X(b.t))},${px(Y(b.a))}`).join('L')}L${px(X(sg[sg.length - 1].t))},${H - padB}L${px(X(sg[0].t))},${H - padB}Z`}
              style={{ fill: `url(#${gradId})` }}
            />
            <path
              d={`M${sg.map((b) => `${px(X(b.t))},${px(Y(b.a))}`).join('L')}`}
              fill="none"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              {...draw}
              data-testid="hr-line"
              data-ink={zonesOn ? 'true' : undefined}
              style={{ ...draw.style, stroke: lineColor }}
            />
          </g>
        ))}
        {m.rhr !== null && m.rhr >= y0 && m.rhr <= y1 && (
          <g aria-hidden="true" data-testid="hr-resting-line">
            <line x1={padL} x2={width - padR} y1={Y(m.rhr)} y2={Y(m.rhr)} strokeDasharray="4 4" strokeWidth="1" style={{ stroke: 'var(--fg-muted)' }} />
            {!phone && (
              <text x={width - padR + 6} y={Y(m.rhr) + 4} fontSize="11" data-testid="hr-resting-label" style={{ fill: 'var(--fg-muted)' }}>
                {`resting ${m.rhr}`}
              </text>
            )}
          </g>
        )}
        <g data-testid="hr-bars">
          {bars.map((b, i) => {
            const k = b.kind === 'nap' ? 'nap' : b.kind === 'sleep' ? 'sleep' : 'work'
            const v = layers[k] && vis(b.s, b.e)
            if (!v) return null
            const x = X(v[0])
            const wd = Math.max(3, X(v[1]) - X(v[0]))
            const hitW = Math.max(44, wd)
            const hx = x + wd / 2 - hitW / 2
            const color = b.kind === 'nap' ? 'var(--c-nap)' : b.kind === 'sleep' ? 'var(--c-sleep)' : 'var(--c-steps)'
            const text = barText(b)
            return (
              <g
                key={`b${i}`}
                role="button"
                tabIndex={0}
                aria-label={`${text}. Zoom in.`}
                data-testid="hr-bar"
                data-kind={b.kind}
                className="cursor-pointer outline-none focus-visible:[&>rect:first-child]:stroke-[color:var(--fg)]"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerMove={(e) => e.stopPropagation()}
                onPointerEnter={() => {
                  setHover(null)
                  setHoverBar(i)
                }}
                onPointerLeave={() => setHoverBar((h) => (h === i ? null : h))}
                onFocus={() => setHoverBar(i)}
                onBlur={() => setHoverBar((h) => (h === i ? null : h))}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={() => onBar(b)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    onBar(b)
                  }
                }}
              >
                <rect x={hx} y={padT - 28} width={hitW} height="44" fill="transparent" strokeWidth="2" rx="4" />
                <rect x={x} y={padT - 18} width={wd} height="8" rx="3" style={{ fill: color }} pointerEvents="none" />
                {b.kind === 'workout' && wd > 60 && (
                  <text x={x + 2} y={padT - 22} fontSize="12" pointerEvents="none" style={{ fill: 'var(--fg-muted)' }}>
                    {b.label}
                  </text>
                )}
              </g>
            )
          })}
        </g>
        <g>
          {labels.map((t) => (
            <g key={t}>
              <line x1={X(t)} x2={X(t)} y1={H - padB} y2={H - padB + 4} aria-hidden="true" style={{ stroke: 'var(--border)' }} />
              <text
                x={X(t)}
                y={H - 8}
                fontSize="11"
                textAnchor="middle"
                aria-hidden="true"
                className={hstep >= 60 ? 'cursor-zoom-in hover:underline' : undefined}
                style={{ fill: 'var(--fg-muted)' }}
                data-hour={hstep >= 60 ? t : undefined}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={hstep >= 60 ? () => onZoom(t, Math.min(t + 60, 1440)) : undefined}
              >
                {axisLabel(t, hstep)}
              </text>
            </g>
          ))}
        </g>
        {drag && (
          <rect
            data-testid="hr-selection"
            x={X(Math.min(drag.a, drag.b))}
            y={padT}
            width={Math.abs(X(drag.b) - X(drag.a))}
            height={bandH}
            style={{ fill: 'var(--fg)', fillOpacity: 0.08 }}
          />
        )}
        {tip && !drag && (
          <g aria-hidden="true">
            <line x1={X(tip.t)} x2={X(tip.t)} y1={padT} y2={H - padB} strokeWidth="1" style={{ stroke: 'var(--fg-muted)' }} />
            <circle cx={X(tip.t)} cy={Y(tip.a)} r="4" strokeWidth="2" style={{ fill: lineColor, stroke: 'var(--surface)' }} />
          </g>
        )}
      </svg>
      {tip && !drag && (
        <ChartTooltip
          anchor={{ x: X(tip.t), top: Y(tip.a) - 4, bottom: Y(tip.a) + 4, halfW: 4 }}
          content={{
            title: step === 1 ? clockMin(tip.start) : rangeText(tip.start, tip.start + step),
            rows: [
              { label: 'Average', value: `${Math.round(tip.a)} bpm` },
              { label: 'Low', value: `${Math.round(tip.mn)}` },
              { label: 'High', value: `${Math.round(tip.mx)}` },
            ],
          }}
        />
      )}
      {hoverBar !== null && !drag && bars[hoverBar] && (() => {
        const b = bars[hoverBar]
        const v = vis(b.s, b.e)
        if (!v) return null
        return (
          <ChartTooltip
            anchor={{ x: (X(v[0]) + X(v[1])) / 2, top: padT - 18 - 4, bottom: padT - 10 + 4, halfW: Math.max(12, (X(v[1]) - X(v[0])) / 2), flipBelow: true }}
            content={{ title: `${barText(b)} · click to zoom in`, rows: [] }}
          />
        )
      })()}
      {zoomed && <span className="sr-only">Zoomed in. Press minus or double-click to zoom out.</span>}
    </div>
  )
}
