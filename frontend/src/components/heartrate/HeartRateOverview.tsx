/* The whole-range strip under the heart-rate chart (mockup "B + overview"): on the card
   colour with a thin border (not grey), the same soft area and line, the same context tints,
   and the zoomed part marked with an outline only. Drag to zoom there; tap to centre the
   current zoom width (120 minutes when not zoomed). */

import { useId, useRef, useState } from 'react'
import { type Bar, type Bucket, type DayModel, type Layers, type Span, DEFAULT_ZOOM_SPAN, MIN_SPAN, barText, centredSpan, padsFor } from './hrModel'

const H = 56

export function HeartRateOverview({
  m,
  bs,
  full,
  zoom,
  layers,
  width,
  phone,
  bars,
  onBar,
  onPick,
}: {
  m: DayModel
  /** 5-minute slots of the whole range. */
  bs: Bucket[]
  full: Span
  zoom: Span | null
  layers: Layers
  width: number
  phone: boolean
  /** The workout, nap and sleep bars: a coloured strip along the top of each, clickable (D-A2). */
  bars: Bar[]
  onBar: (b: Bar) => void
  /** A span to zoom to (drag, or a tap centred on the current zoom width). */
  onPick: (span: Span) => void
}) {
  const gradId = `hr-ov-${useId().replace(/:/g, '')}`
  const from = useRef<number | null>(null)
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null)
  const { padL, padR } = padsFor(phone)
  const plotW = Math.max(1, width - padL - padR)
  if (!bs.length) return null
  const lo = Math.min(...bs.map((b) => b.a))
  const hi = Math.max(...bs.map((b) => b.a))
  const X = (t: number) => padL + ((t - full[0]) / (full[1] - full[0] || 1)) * plotW
  const Y = (v: number) => 5 + (1 - (v - lo) / (hi - lo || 1)) * (H - 10)
  const vis = (a: number, b: number): [number, number] | null => {
    const s = Math.max(a, full[0])
    const e = Math.min(b, full[1])
    return e > s ? [s, e] : null
  }
  const line = bs.map((b) => `${X(b.t).toFixed(1)},${Y(b.a).toFixed(1)}`)

  const toT = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = r.width > 0 ? ((e.clientX - r.left) * width) / r.width : e.clientX
    return Math.min(full[1], Math.max(full[0], full[0] + ((x - padL) / plotW) * (full[1] - full[0])))
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${H}`}
      width={width}
      height={H}
      role="img"
      aria-label="Whole range overview. Drag to zoom to a part, or tap to centre the zoom there."
      data-testid="hr-overview"
      className="mt-2 block max-w-full cursor-crosshair touch-pan-y select-none"
      onPointerDown={(e) => {
        const t = toT(e)
        from.current = t
        setDrag({ a: t, b: t })
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }}
      onPointerMove={(e) => from.current !== null && setDrag({ a: from.current, b: toT(e) })}
      onPointerCancel={() => {
        from.current = null
        setDrag(null)
      }}
      onPointerUp={(e) => {
        if (from.current === null) return
        const t = toT(e)
        const a = Math.min(from.current, t)
        const b = Math.max(from.current, t)
        from.current = null
        setDrag(null)
        if (b - a >= MIN_SPAN) {
          onPick([Math.floor(a), Math.ceil(b)])
        } else {
          onPick(centredSpan(t, Math.max(60, zoom ? zoom[1] - zoom[0] : DEFAULT_ZOOM_SPAN), full))
        }
      }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--c-heart)', stopOpacity: 0.5 }} />
          <stop offset="1" style={{ stopColor: 'var(--c-heart)', stopOpacity: 0.12 }} />
        </linearGradient>
      </defs>
      <rect x={padL + 0.5} y={0.5} width={plotW - 1} height={H - 1} rx="6" strokeWidth="1" style={{ fill: 'var(--surface)', stroke: 'var(--border)' }} />
      {m.sleep.map((s, i) => {
        const k = s.kind === 'nap' ? 'nap' : 'sleep'
        const v = layers[k] && vis(s.s, s.e)
        return v ? <rect key={`s${i}`} data-testid={`hr-ov-${k}`} x={X(v[0])} y={1} width={X(v[1]) - X(v[0])} height={H - 2} style={{ fill: k === 'nap' ? 'var(--band-nap)' : 'var(--band-sleep)' }} /> : null
      })}
      {layers.work &&
        m.workouts.map((w, i) => {
          const v = vis(w.s, w.e)
          return v ? <rect key={`w${i}`} data-testid="hr-ov-workout" x={X(v[0])} y={1} width={Math.max(2, X(v[1]) - X(v[0]))} height={H - 2} style={{ fill: 'var(--band-work)' }} /> : null
        })}
      <path d={`M${line.join('L')}L${X(bs[bs.length - 1].t)},${H - 1}L${X(bs[0].t)},${H - 1}Z`} style={{ fill: `url(#${gradId})` }} />
      {layers.dip &&
        m.dips.map((d, i) => {
          const v = vis(d.s, d.e)
          return v ? <rect key={`d${i}`} data-testid="hr-ov-dip" x={X(v[0])} y={1} width={X(v[1]) - X(v[0])} height={H - 2} style={{ fill: 'var(--band-quiet)' }} /> : null
        })}
      {layers.quiet &&
        m.quiet &&
        (() => {
          const v = vis(m.quiet.s, m.quiet.e)
          return v ? (
            <rect data-testid="hr-ov-quiet" x={X(v[0])} y={1.5} width={X(v[1]) - X(v[0])} height={H - 3} rx="3" fill="none" strokeDasharray="4 3" style={{ stroke: 'var(--c-hrv)' }} />
          ) : null
        })()}
      <path d={`M${line.join('L')}`} fill="none" strokeWidth="1.2" strokeLinejoin="round" style={{ stroke: 'var(--c-heart)' }} />
      <g data-testid="hr-ov-bars">
        {bars.map((b, i) => {
          const k = b.kind === 'nap' ? 'nap' : b.kind === 'sleep' ? 'sleep' : 'work'
          const v = layers[k] && vis(b.s, b.e)
          if (!v) return null
          const x = X(v[0])
          const wd = Math.max(3, X(v[1]) - X(v[0]))
          const hitW = Math.max(44, wd)
          const color = b.kind === 'nap' ? 'var(--c-nap)' : b.kind === 'sleep' ? 'var(--c-sleep)' : 'var(--c-steps)'
          return (
            <g
              key={`b${i}`}
              role="button"
              tabIndex={0}
              aria-label={`${barText(b)}. Zoom in.`}
              data-testid="hr-ov-bar"
              data-kind={b.kind}
              className="cursor-pointer outline-none focus-visible:[&>rect:first-child]:stroke-[color:var(--fg)]"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onBar(b)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onBar(b)
                }
              }}
            >
              <title>{`${barText(b)} · click to zoom in`}</title>
              <rect x={x + wd / 2 - hitW / 2} y={0} width={hitW} height="24" fill="transparent" strokeWidth="2" rx="4" />
              <rect x={x} y={3} width={wd} height="6" rx="3" style={{ fill: color }} pointerEvents="none" />
            </g>
          )
        })}
      </g>
      {zoom && <rect data-testid="hr-ov-window" x={X(zoom[0])} y={1} width={Math.max(3, X(zoom[1]) - X(zoom[0]))} height={H - 2} rx="3" fill="none" strokeWidth="1.5" style={{ stroke: 'var(--fg)' }} />}
      {drag && <rect x={X(Math.min(drag.a, drag.b))} y={1} width={Math.abs(X(drag.b) - X(drag.a))} height={H - 2} style={{ fill: 'var(--fg)', fillOpacity: 0.08 }} />}
    </svg>
  )
}
