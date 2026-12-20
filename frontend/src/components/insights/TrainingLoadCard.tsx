/* Insights → "Training load" (0.13, replaces the active-minutes check): heart load against your usual week, read
   together with recovery. This week's % on top; the last 8 weeks as columns coloured by status, each with its own
   usual band (80–110%) and target line behind it, the selected week shaded (a running week is outlined); a recovery
   row (the week's average score in a circle, orange when below your normal); the selected week's finding with its
   numbers; and the findings past weeks would have shown, each a button that selects that week.
   Above them, 14 days day by day, daily heart load beside HRV (LoadRecoveryPair), following the selected week.
   Wording says "risk", never certainty. Each column is one button: it selects the week and its tooltip has the recovery too. */

import { useState } from 'react'
import { type HeartLoadWeek, type TrainingLoad } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { growProps, useInnerMotion } from '../../lib/motion'
import { makePin } from '../../lib/pins'
import { barAnchor, useChartTip } from '../ChartTooltip'
import { StatusChip } from '../heartload/StatusChip'
import { STATUS_INFO, STATUS_ORDER, findingView, pctText, shortDay, statusFill } from '../heartload/heartLoadModel'
import { columnAnchorX } from '../goals/barColumns'
import { Card, CardHead, EmptyState, LegendItem } from '../ui'
import { LoadRecoveryPair } from './LoadRecoveryPair'
import { useMeasuredWidth } from '../vitals/chartMath'

const PLOT_H = 150
const monthShort = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleDateString('en-US', { month: 'short' })
const AXIS_W = 36
const GAP = 4
const LABEL_H = 32
const CIRCLE = 30
const R = (n: number) => Math.round(n)

function Circle({ week, normal }: { week: HeartLoadWeek; normal: number }) {
  if (week.recovery_avg === null) {
    return (
      <span aria-hidden="true" className="grid place-items-center rounded-full border border-dashed border-rule-strong text-xs text-fg-muted" style={{ width: CIRCLE, height: CIRCLE }}>
        –
      </span>
    )
  }
  const low = week.recovery_avg < normal
  const color = low ? 'var(--st-too-much)' : 'var(--c-nap)'
  return (
    <span
      data-testid="hl-rec"
      data-low={low || undefined}
      className="grid place-items-center rounded-full border font-heading text-xs font-bold text-fg tabular-nums"
      style={{ width: CIRCLE, height: CIRCLE, borderColor: color, background: `color-mix(in srgb, ${color} 16%, var(--surface))` }}
    >
      {R(week.recovery_avg)}
    </span>
  )
}

function tipRows(w: HeartLoadWeek, normal: number): { label?: string; value: string }[] {
  const rows: { label?: string; value: string }[] = [
    { value: `${formatNumber(R(w.total))}${w.target !== null ? ` · ${pctText(w.pct)}${w.status ? ` · ${STATUS_INFO[w.status].label}` : ''}` : ' · no target yet'}${w.partial ? ' (so far)' : ''}` },
  ]
  rows.push({
    value:
      w.recovery_avg === null
        ? 'Recovery: no scores'
        : `Recovery ${R(w.recovery_avg)} on average · below your normal (${R(normal)}) on ${w.recovery_low_days} of ${w.recovery_days} days`,
  })
  return rows
}

export function TrainingLoadCard({ load, normal }: { load: TrainingLoad; normal: number }) {
  const weeks = load.weeks
  const [picked, setPicked] = useState<number | null>(null)
  const idx = Math.min(picked ?? weeks.length - 1, weeks.length - 1)
  const inner = useInnerMotion()
  const [rowRef, width] = useMeasuredWidth(300)
  const sel = weeks[idx]

  const top = Math.max(1, ...weeks.map((w) => Math.max(w.total, (w.target ?? 0) * 1.5))) * 1.05
  const y = (v: number) => (v / top) * PLOT_H
  const [tipRef, tip] = useChartTip(
    weeks.map((w, i) => {
      const { x, w: cw } = columnAnchorX(i, weeks.length, width, GAP)
      return {
        anchor: barAnchor(AXIS_W + x, PLOT_H - y(w.total), PLOT_H, cw),
        content: { title: `Week of ${shortDay(w.start)}${i === weeks.length - 1 ? ' (this week)' : ''}`, rows: tipRows(w, normal) },
      }
    }),
  )

  if (weeks.length === 0) {
    return (
      <Card as="section" id="training-load" aria-labelledby="training-load-h" className="@[704px]:col-span-2">
        <CardHead id="training-load-h" title="Training load" />
        <EmptyState title="Not enough data yet" icon="clock">
          Heart load is worked out from your heart rate once some minutes have synced.
        </EmptyState>
      </Card>
    )
  }

  const finding = sel.finding ? findingView(sel.finding, sel, normal) : null
  const past = weeks.map((w, i) => ({ w, i })).filter(({ w, i }) => w.finding && i !== idx)
  const isCurrent = idx === weeks.length - 1
  const ask = makePin(
    'Training load · heart load',
    { week: `${sel.start} to ${sel.end}`, total: R(sel.total), percent: sel.pct !== null ? R(sel.pct) : null, status: sel.status, finding: sel.finding?.kind ?? null },
    { metric: 'heart_load', range: `${weeks[0].start} to ${weeks[weeks.length - 1].end}` },
  )
  const anyNoTarget = weeks.some((w) => w.target === null)
  const summary = `Heart load, last ${weeks.length} weeks, as a percent of your usual: ${weeks.map((w) => `week of ${shortDay(w.start)} ${w.pct === null ? 'no target yet' : pctText(w.pct)}`).join(', ')}.`

  return (
    <Card as="section" id="training-load" aria-labelledby="training-load-h" className="@[704px]:col-span-2">
      <CardHead id="training-load-h" title="Training load" ask={ask} />
      {/* Day by day on top; it follows the week selected in the columns below. */}
      <LoadRecoveryPair weeks={weeks} idx={idx} />
      <h3 className="m-0 mb-1 font-heading text-base font-bold" data-testid="tl-weeks-h">
        Week by week · last {weeks.length} weeks
      </h3>
      <div className="font-heading text-[1.75rem] leading-tight font-bold tabular-nums" data-testid="tl-pct">
        {pctText(sel.pct)}{' '}
        <small className="font-body text-sm font-normal text-fg-muted">
          {sel.pct === null ? 'no target yet' : isCurrent ? `of your usual week${sel.partial ? ' so far' : ''}` : `of your usual week · week of ${shortDay(sel.start)}`}
        </small>
      </div>

      <div ref={tipRef} role="group" aria-label={summary} className="relative mt-3">
        <div className="grid" style={{ gridTemplateColumns: `${AXIS_W}px minmax(0, 1fr)` }}>
          <div aria-hidden="true" className="relative text-xs text-fg-muted" style={{ height: PLOT_H }}>
            {[0, 0.5, 1].map((f) => (
              <span key={f} className="absolute right-1.5 -translate-y-1/2 tabular-nums" style={{ top: PLOT_H - y(top * f * 0.95) }}>
                {formatNumber(Math.round((top * f * 0.95) / 100) * 100)}
              </span>
            ))}
          </div>
          <div ref={rowRef} className="relative flex min-w-0" style={{ gap: GAP }}>
            {weeks.map((w, i) => {
              const on = i === idx
              const grow = growProps(inner, i, 'y')
              const running = w.partial
              return (
                <button
                  key={w.start}
                  type="button"
                  {...tip.bind(i)}
                  role={undefined}
                  aria-pressed={on}
                  data-testid="tl-week"
                  data-start={w.start}
                  onClick={() => {
                    tip.bind(i).onClick()
                    setPicked(i)
                  }}
                  className={`flex min-w-0 flex-1 cursor-pointer flex-col items-stretch rounded-md border-0 p-0 outline-offset-2 ${on ? 'bg-surface-2' : 'bg-transparent'}`}
                >
                  <span className="relative block border-b border-rule" style={{ height: PLOT_H }}>
                    {w.target !== null && (
                      <>
                        <i
                          aria-hidden="true"
                          className="absolute inset-x-0.5"
                          style={{ bottom: y(w.target * 0.8), height: y(w.target * 0.3), background: 'color-mix(in srgb, var(--st-maintaining) 14%, transparent)' }}
                        />
                        <i aria-hidden="true" className="absolute inset-x-0.5 border-t border-dashed" style={{ bottom: y(w.target), borderColor: 'var(--fg-muted)' }} />
                      </>
                    )}
                    <i
                      data-testid="tl-bar"
                      data-status={w.status ?? 'none'}
                      className={`absolute bottom-0 block rounded-t-[3px] ${grow.className ?? ''}`}
                      style={{
                        left: '21%',
                        right: '21%',
                        height: Math.max(2, y(w.total)),
                        background: running ? `color-mix(in srgb, ${statusFill(w.status)} 55%, var(--surface))` : w.status === null ? 'var(--track)' : statusFill(w.status),
                        border: running ? '2px dashed var(--fg)' : w.status === null ? '1.5px solid var(--rule-strong)' : undefined,
                        ...grow.style,
                      }}
                    />
                  </span>
                  <span aria-hidden="true" className={`block pt-0.5 text-center text-xs leading-[14px] tabular-nums ${on ? 'font-bold text-fg' : 'text-fg-muted'}`} style={{ height: LABEL_H }}>
                    {Number(w.start.slice(8))}
                    {(i === 0 || w.start.slice(5, 7) !== weeks[i - 1].start.slice(5, 7)) && <span className="block">{monthShort(w.start)}</span>}
                  </span>
                  <span className="mx-auto mb-1 block" style={{ height: CIRCLE }}>
                    <Circle week={w} normal={normal} />
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <p className="m-0 mt-1 text-xs text-fg-muted" style={{ paddingLeft: AXIS_W }}>
          Under each week: recovery score, week average
        </p>
        {tip.node}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted" data-testid="tl-legend">
        {STATUS_ORDER.map((s) => (
          <LegendItem key={s} color={STATUS_INFO[s].fill}>
            {STATUS_INFO[s].label}
          </LegendItem>
        ))}
        {anyNoTarget && <LegendItem color="var(--track)">No target yet</LegendItem>}
        <LegendItem color="color-mix(in srgb, var(--st-maintaining) 25%, var(--surface))">Usual band (80–110%)</LegendItem>
        <LegendItem color="var(--fg-muted)" kind="dashed">
          Target
        </LegendItem>
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden="true" className="inline-block h-3 w-3 rounded-full border" style={{ borderColor: 'var(--c-nap)' }} />
          Recovery (orange: below your normal of {R(normal)})
        </span>
      </div>

      {finding ? (
        <div
          data-testid="tl-finding"
          className="mt-4 rounded-card-sm border border-border border-l-4 p-3.5"
          style={{ borderLeftColor: STATUS_INFO[finding.status].fill }}
        >
          <h3 className="m-0 mb-1 flex flex-wrap items-center gap-2 font-heading text-base font-bold">
            <StatusChip status={finding.status} small>
              {finding.title}
            </StatusChip>
            <span className="text-sm font-normal text-fg-muted">{isCurrent ? 'this week' : `week of ${shortDay(sel.start)}`}</span>
          </h3>
          <p className="m-0 max-w-[68ch] text-[0.9375rem]">{finding.text}</p>
          {finding.note && <p className="m-0 mt-1.5 text-sm text-fg-muted">{finding.note}</p>}
        </div>
      ) : (
        <p className="m-0 mt-4 text-[0.9375rem] text-fg-muted" data-testid="tl-nothing">
          Nothing to report: heart load {sel.pct === null ? 'has no target yet (it comes after 3 full weeks)' : `is ${pctText(sel.pct)} of your usual${sel.status ? `, ${STATUS_INFO[sel.status].label.toLowerCase()}` : ''}`}.
        </p>
      )}

      {past.length > 0 && (
        <div className="mt-4" data-testid="tl-past">
          <p className="m-0 mb-1 text-sm text-fg-muted">Other weeks that would have shown a finding:</p>
          <ul className="m-0 grid list-none gap-1 p-0">
            {past.map(({ w, i }) => {
              const f = findingView(w.finding!, w, normal)
              return (
                <li key={w.start} className="flex flex-wrap items-center gap-x-2 text-sm">
                  <button
                    type="button"
                    data-testid="tl-past-btn"
                    onClick={() => setPicked(i)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-surface px-3 font-heading text-sm font-semibold text-fg"
                  >
                    <i aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: STATUS_INFO[f.status].fill }} />
                    Week of {shortDay(w.start)}
                  </button>
                  <span>{f.title}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </Card>
  )
}
