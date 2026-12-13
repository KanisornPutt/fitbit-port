/* RH-05 (0.11.1): a night's overnight HRV, from the 5-minute readings the tracker takes
   while you sleep. The "Through the night" card shows the stage timeline with the HRV
   curve under it on the same time axis (mockup option A, picked 2026-12-13). It is its
   own full-width card below the calendar, so the selected-night panel stays short and
   the calendar beside it doesn't stretch. Colours come only from CSS variables. */

import { useState } from 'react'
import { formatDay } from '../../lib/dates'
import { Card, CardHead } from '../ui'
import type { Night } from './sleepModel'
import { SleepTimeline } from './SleepTimeline'
import type { NightHrv, SleepSegment } from '../../lib/api'
import { formatClock } from '../../lib/dates'
import { ChartTooltip } from '../ChartTooltip'
import { minutesFrom } from '../today/sleepAxis'
import { hourLabel, hourTicks } from './timeline'
import { useElementWidth } from './useElementWidth'

/** Same side padding as SleepTimeline, so both charts share one time axis. */
const PAD_L = 52
const PAD_R = 10
const AXIS = 22
const FALLBACK_WIDTH = 520
/** Readings further apart than this are a gap in the line, not a slope. */
const GAP_MINUTES = 11

type Point = { m: number; v: number; time: string }

function toPoints(samples: [string, number][], dayKey: string): Point[] {
  return samples.map(([time, v]) => ({ m: minutesFrom(dayKey, time), v, time }))
}

export function hrvFigures(hrv: NightHrv) {
  const vals = hrv.samples.map((s) => s[1])
  if (!vals.length) return null
  const peak = hrv.samples.reduce((a, s) => (s[1] > a[1] ? s : a))
  return { low: Math.min(...vals), high: Math.max(...vals), peakAt: peak[0] }
}

function linePath(pts: Point[], X: (m: number) => number, Y: (v: number) => number): string {
  return pts.map((p, i) => `${i && p.m - pts[i - 1].m <= GAP_MINUTES ? 'L' : 'M'}${X(p.m).toFixed(1)},${Y(p.v).toFixed(1)}`).join('')
}

function yRange(pts: Point[], band: { low: number; high: number } | null): [number, number] {
  const v = pts.map((p) => p.v).concat(band ? [band.low, band.high] : [])
  return [Math.max(0, Math.floor(Math.min(...v) / 10) * 10 - 5), Math.ceil(Math.max(...v) / 10) * 10 + 5]
}

/** A value-over-time line aligned to the stage timeline above it (same `segments` span):
 *  the overnight HRV curve, or a nap's heart rate (RN-06). */
function TimeCurve({
  samples,
  segments,
  band = null,
  refLine = null,
  color,
  unit,
  label,
  height = 160,
}: {
  samples: [string, number][]
  segments: SleepSegment[]
  band?: { low: number; high: number } | null
  refLine?: number | null
  color: string
  unit: string
  label: string
  height?: number
}) {
  const padL = PAD_L
  const padR = PAD_R
  const [ref, measured] = useElementWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  if (!samples.length || !segments.length) return null
  const W = measured > 0 ? measured : FALLBACK_WIDTH
  const dayKey = segments[0].start
  const x0 = minutesFrom(dayKey, segments[0].start)
  const x1 = minutesFrom(dayKey, segments[segments.length - 1].end)
  const pts = toPoints(samples, dayKey)
  const [lo, hi] = yRange(pts, band)
  const plotW = W - padL - padR
  const top = 6
  const plotH = height - top - AXIS
  const X = (m: number) => padL + ((m - x0) / (x1 - x0 || 1)) * plotW
  const Y = (v: number) => top + plotH - ((v - lo) / (hi - lo)) * plotH
  const tip = active === null ? null : pts[active]

  function onMove(e: React.MouseEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    let best = -1
    pts.forEach((p, i) => {
      if (best < 0 || Math.abs(X(p.m) - x) < Math.abs(X(pts[best].m) - x)) best = i
    })
    setActive(best >= 0 && Math.abs(X(pts[best].m) - x) < 14 ? best : null)
  }

  return (
    <figure ref={ref} className="relative m-0">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        width={W}
        height={height}
        role="img"
        aria-label={`${label}, ${Math.round(Math.min(...pts.map((p) => p.v)))} to ${Math.round(Math.max(...pts.map((p) => p.v)))} ${unit}, ${pts.length} readings`}
        className="block max-w-full"
        onMouseMove={onMove}
        onMouseLeave={() => setActive(null)}
      >
        {band && (
          <rect x={padL} y={Y(band.high)} width={plotW} height={Math.max(0, Y(band.low) - Y(band.high))} style={{ fill: 'var(--band-hrv)' }} />
        )}
        <g aria-hidden="true">
          {[lo, Math.round((lo + hi) / 2), hi].map((v) => (
            <text key={v} x={PAD_L - 8} y={Y(v) + 4} fontSize="12" textAnchor="end" style={{ fill: 'var(--fg-muted)' }}>
              {v}
            </text>
          ))}
        </g>
        {refLine !== null && (
          <line x1={padL} x2={W - padR} y1={Y(refLine)} y2={Y(refLine)} strokeDasharray="4 4" strokeWidth="1" style={{ stroke: 'var(--fg-muted)' }} />
        )}
        <path d={linePath(pts, X, Y)} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: color }} />
        {tip && <circle cx={X(tip.m)} cy={Y(tip.v)} r="4" style={{ fill: color, stroke: 'var(--surface)' }} strokeWidth="2" />}
        <g aria-hidden="true">
          {hourTicks(x0, x1, plotW).map((t) => (
            <text key={t} x={X(t)} y={height - 5} fontSize="12" textAnchor="middle" style={{ fill: 'var(--fg-muted)' }}>
              {hourLabel(t)}
            </text>
          ))}
        </g>
      </svg>
      {tip && (
        <ChartTooltip
          anchor={{ x: X(tip.m), top: Y(tip.v) - 4, bottom: Y(tip.v) + 4, halfW: 4 }}
          content={{ title: formatClock(tip.time), rows: [{ value: `${Math.round(tip.v)} ${unit}` }] }}
        />
      )}
    </figure>
  )
}

/** The overnight HRV curve, aligned to the stage timeline above it (same `segments` span). */
export function HrvCurve({ hrv, segments, height = 160 }: { hrv: NightHrv; segments: SleepSegment[]; height?: number }) {
  return (
    <TimeCurve samples={hrv.samples} segments={segments} band={hrv.range} refLine={hrv.nightly_ms} color="var(--c-hrv)" unit="ms" label="Overnight HRV" height={height} />
  )
}

/** RN-06 (naps): a nap's per-minute heart rate, on the nap's stage-timeline axis. */
export function NapHeartRateCurve({ samples, segments }: { samples: [string, number][]; segments: SleepSegment[] }) {
  return <TimeCurve samples={samples} segments={segments} color="var(--c-heart)" unit="bpm" label="Heart rate during the nap" />
}

function Figure({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div>
      <span className="block text-sm text-fg-muted">{label}</span>
      <span className="font-heading text-lg font-bold tabular-nums">
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-fg-muted">{unit}</span>}
      </span>
    </div>
  )
}

export function HrvFigures({ hrv }: { hrv: NightHrv }) {
  const f = hrvFigures(hrv)
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      <Figure label="Night's HRV" value={hrv.nightly_ms === null ? '—' : String(Math.round(hrv.nightly_ms))} unit="ms" />
      <Figure label="Overnight range" value={f ? `${Math.round(f.low)}–${Math.round(f.high)}` : '—'} unit="ms" />
      <Figure label="Highest at" value={f ? formatClock(f.peakAt) : '—'} />
      <Figure label="Readings cover" value={hrv.coverage === null ? '—' : `${Math.round(hrv.coverage * 100)}%`} unit="of sleep" />
    </div>
  )
}

export function HrvNightNote({ hrv }: { hrv: NightHrv }) {
  if (hrv.low_quality && hrv.coverage !== null) {
    return (
      <p className="m-0 text-sm text-attention-text">
        Readings covered only {Math.round(hrv.coverage * 100)}% of this night, so its HRV is left out of your score and trend. Gaps are where the tracker took no readings.
      </p>
    )
  }
  return <p className="m-0 text-sm text-fg-muted">Shaded: your normal range. Dashed: the night's HRV.</p>
}

const SUB = 'mb-2 text-sm font-semibold tracking-[0.08em] text-fg-muted uppercase'

/** RN-06 (naps): Night / Nap 14:10 switch, shown only when the day has naps. */
function NapSwitch({ night, view, onPick }: { night: Night; view: string; onPick: (id: string) => void }) {
  const options = [{ id: 'night', label: 'Night' }, ...[...night.naps].sort((a, b) => a.start_time.localeCompare(b.start_time)).map((n) => ({ id: n.id, label: `Nap ${formatClock(n.start_time)}` }))]
  return (
    <div role="group" aria-label="Show the night or a nap" className="mb-4 inline-flex flex-wrap gap-1 rounded-full border border-border p-1">
      {options.map((o) => {
        const on = o.id === view
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(o.id)}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold ${on ? 'bg-main-text text-on-main' : 'text-fg hover:bg-surface-2'}`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function NapView({ nap }: { nap: Night['naps'][number] }) {
  const hr = nap.heart_rate ?? []
  const avg = hr.length ? hr.reduce((a, [, v]) => a + v, 0) / hr.length : null
  const low = hr.length ? Math.min(...hr.map(([, v]) => v)) : null
  return (
    <div className="grid gap-5" data-testid="nap-view">
      <div>
        <div className={SUB}>Sleep stages</div>
        <SleepTimeline segments={nap.segments} />
      </div>
      <div data-testid="nap-heart-rate">
        <div className={SUB}>Heart rate</div>
        {hr.length > 0 ? (
          <>
            <div className="mb-2 flex flex-wrap gap-x-6 gap-y-2">
              <Figure label="Average" value={String(Math.round(avg!))} unit="bpm" />
              <Figure label="Lowest" value={String(Math.round(low!))} unit="bpm" />
            </div>
            <NapHeartRateCurve samples={hr} segments={nap.segments} />
          </>
        ) : (
          <p className="m-0 text-sm text-fg-muted">No heart-rate readings for this nap.</p>
        )}
        <p className="m-0 mt-1.5 text-sm text-fg-muted">HRV isn't measured during naps, so this shows heart rate.</p>
      </div>
    </div>
  )
}

/** "Through the night": the stage timeline and, when the night has readings, the overnight
 *  HRV curve under it. Rendered only for a synced night. On a day with naps, a switch shows
 *  a nap instead (RN-06): its stage timeline and heart rate. */
export function ThroughTheNight({ night }: { night: Night | undefined }) {
  // The pick belongs to one day: choosing another day goes back to the night.
  const [pick, setPick] = useState<{ date: string; id: string } | null>(null)
  if (!night) return null
  const view = pick && pick.date === night.date && night.naps.some((n) => n.id === pick.id) ? pick.id : 'night'
  const nap = view === 'night' ? undefined : night.naps.find((n) => n.id === view)
  const s = night.main
  const hrv = s.hrv && s.hrv.samples.length > 0 ? s.hrv : null
  return (
    <Card as="section" aria-labelledby="ttn-h" className="mb-6" data-testid="through-the-night">
      <CardHead id="ttn-h" title={nap ? 'During the nap' : 'Through the night'} aside={formatDay(night.date)} />
      {night.naps.length > 0 && <NapSwitch night={night} view={view} onPick={(id) => setPick({ date: night.date, id })} />}
      {nap ? (
        <NapView nap={nap} />
      ) : (
        <div className="grid gap-5">
          <div>
            <div className={SUB}>Sleep stages</div>
            <SleepTimeline segments={s.segments} />
          </div>
          {hrv && (
            <div data-testid="overnight-hrv">
              <div className={SUB}>Overnight HRV</div>
              <div className="mb-2">
                <HrvFigures hrv={hrv} />
              </div>
              <HrvCurve hrv={hrv} segments={s.segments} />
              <div className="mt-1.5">
                <HrvNightNote hrv={hrv} />
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
