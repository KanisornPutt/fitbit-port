/* 0.13 (daytime heart rate): the "Heart rate through the day" card at the top of Vitals.
   It has its own data (one day of minutes from /api/heart-rate/day), its own loading and
   error states, and picks its own day (`/vitals?day=YYYY-MM-DD`, absent = today), so it
   never holds up the nightly cards below it. Requirements: requirements-daytime-heart-rate.md
   (D-H1..D-H8, RD-06..RD-08). Dips and the quietest stretch are the server's; the 5-minute
   slots and every zoom are made here from the minutes. */

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { type HeartRateDay, fetchHeartRateDay } from '../../lib/api'
import { formatClockAt, formatDay, localDateKey } from '../../lib/dates'
import { Skeleton } from '../Motion'
import { Card, CardHead, EmptyState } from '../ui'
import { addDays } from '../vitals/chartMath'
import { useElementWidth } from '../sleep/useElementWidth'
import { HeartRateChart } from './HeartRateChart'
import { HeartRateOverview } from './HeartRateOverview'
import { LayerChips, LayersButton, type ZonesControl } from './LayerControl'
import { WorkoutPanel } from './WorkoutPanel'
import {
  type Bar,
  type Detail,
  type LayerKey,
  type Layers,
  type Range,
  type Span,
  MAX_SOURCE_WORDS,
  PHONE_WIDTH,
  barForZoom,
  barText,
  barZoom,
  bucketize,
  chartSummary,
  clampSpan,
  clockMin,
  dayModel,
  dipsNote,
  effectiveZoom,
  dayBars,
  figures,
  fullRange,
  hhmm,
  insideWaking,
  loadLayers,
  pan,
  parseZoom,
  rangeText,
  saveLayers,
  searchOf,
  stepFor,
  zonesShown,
  zoomIn,
} from './hrModel'

const FALLBACK_WIDTH = 900
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const REFRESH_MS = 5 * 60_000

const SEG = 'inline-flex flex-wrap gap-1 rounded-full border border-border p-1'
const SEG_BTN = 'min-h-11 rounded-full px-3.5 text-sm font-semibold sm:px-4'
const segOn = (on: boolean) => `${SEG_BTN} ${on ? 'bg-main-text text-on-main' : 'text-fg hover:bg-surface-2'}`
const NAV_BTN =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border px-3 text-lg font-semibold text-fg hover:bg-surface-2 disabled:cursor-not-allowed disabled:text-fg-muted disabled:opacity-40 disabled:hover:bg-transparent'

function Figure({ label, value, small }: { label: string; value: string; small?: string }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="m-0 font-heading text-lg font-bold tabular-nums">
        {value}
        {small && (
          <>
            {' '}
            <span className="text-sm font-normal text-fg-muted">{small}</span>
          </>
        )}
      </dd>
    </div>
  )
}

/** The picked day from the URL: a real date that isn't in the future, else today. */
export function useDay(): [string, string, (d: string) => void] {
  const today = localDateKey()
  const params = useSearchParams()[0]
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const raw = params.get('day')
  const day = raw && DAY_RE.test(raw) && raw <= today ? raw : today
  const setDay = (d: string) => {
    const next = new URLSearchParams(params)
    if (d === today) next.delete('day')
    else next.set('day', d)
    navigate({ pathname, search: searchOf(next) }, { replace: true })
  }
  return [day, today, setDay]
}

/** The card's query; the Vitals page runs the same one so the page lands at once (0.10 rule:
    a page waits for its data, no layout shift). Same key, so it's fetched once. */
export function heartRateDayQuery(day: string, isToday: boolean) {
  return {
    queryKey: ['heart-rate-day', day],
    queryFn: () => fetchHeartRateDay(day),
    placeholderData: keepPreviousData,
    refetchInterval: isToday ? REFRESH_MS : (false as const),
  }
}

export function HeartRateDayCard() {
  const [day, today, setDay] = useDay()
  const isToday = day === today
  const [range, setRange] = useState<Range>('waking')
  const [detail, setDetail] = useState<Detail>('auto')
  // Zoom stack, in minutes of the day: it survives stepping to another day (compare the same
  // hours across days) and is cleared when the range switch changes.
  // A zoom in the URL (`?from=HH:MM&to=HH:MM`, RA-02) opens the card already zoomed; the URL then follows
  // every zoom with replace, so one view = one history entry.
  const params = useSearchParams()[0]
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [stack, setStack] = useState<Span[]>(() => {
    const z = parseZoom(params.get('from'), params.get('to'))
    return z ? [z] : []
  })
  const [urlChecked, setUrlChecked] = useState(false)
  const [layers, setLayers] = useState<Layers>(loadLayers)
  const [ref, measured] = useElementWidth<HTMLDivElement>()
  const width = measured > 0 ? measured : FALLBACK_WIDTH
  const phone = measured > 0 && measured < PHONE_WIDTH

  const q = useQuery(heartRateDayQuery(day, isToday))

  // Once the day is known: a zoom from the URL that lies outside the waking window moves the range to 24 hours.
  if (!urlChecked && q.data) {
    setUrlChecked(true)
    if (stack[0] && !insideWaking(dayModel(q.data), stack[0])) setRange('24h')
  }

  function syncZoomUrl(from: string | null, to: string | null) {
    if (params.get('from') === from && params.get('to') === to) return
    const next = new URLSearchParams(params)
    if (from && to) {
      next.set('from', from)
      next.set('to', to)
    } else {
      next.delete('from')
      next.delete('to')
    }
    navigate({ pathname, search: searchOf(next) }, { replace: true })
  }

  const toggle = (k: LayerKey) =>
    setLayers((cur) => {
      const next = { ...cur, [k]: !cur[k] }
      saveLayers(next)
      return next
    })

  function pickRange(r: Range) {
    if (r === range) return
    setRange(r)
    setStack([])
  }

  return (
    <Card as="section" aria-labelledby="hr-day-h" className="mb-5 @[704px]:mb-6" data-testid="hr-day-card">
      <CardHead id="hr-day-h" title="Heart rate through the day" />
      <div ref={ref}>
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
          <button type="button" aria-label="Previous day" className={NAV_BTN} onClick={() => setDay(addDays(day, -1))}>
            ‹
          </button>
          <b className="min-w-[7.5rem] text-center font-heading text-[0.9375rem]" aria-live="polite" data-testid="hr-day-label">
            {isToday ? 'Today' : formatDay(day)}
          </b>
          <button type="button" aria-label="Next day" className={NAV_BTN} disabled={isToday} onClick={() => setDay(addDays(day, 1))}>
            ›
          </button>
          {!isToday && (
            <button type="button" className="min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2" onClick={() => setDay(today)}>
              Today
            </button>
          )}
        </div>
        {q.isLoading ? (
          <div className="grid gap-3">
            <p className="sr-only" role="status">
              Loading heart rate…
            </p>
            <Skeleton className="h-64" />
          </div>
        ) : q.isError || !q.data ? (
          <EmptyState title="Couldn't load heart rate" icon="alert">
            The local server didn't answer. Check it's running, then reload.
          </EmptyState>
        ) : (
          <Body
            data={q.data}
            busy={q.isPlaceholderData}
            isToday={isToday}
            range={range}
            onRange={pickRange}
            detail={detail}
            onDetail={setDetail}
            stack={stack}
            setStack={setStack}
            layers={layers}
            onToggle={toggle}
            width={width}
            phone={phone}
            onZoomUrl={syncZoomUrl}
          />
        )}
      </div>
    </Card>
  )
}

function Body({
  data,
  busy,
  isToday,
  range,
  onRange,
  detail,
  onDetail,
  stack,
  setStack,
  layers,
  onToggle,
  width,
  phone,
  onZoomUrl,
}: {
  data: HeartRateDay
  busy: boolean
  isToday: boolean
  range: Range
  onRange: (r: Range) => void
  detail: Detail
  onDetail: (d: Detail) => void
  stack: Span[]
  setStack: React.Dispatch<React.SetStateAction<Span[]>>
  layers: Layers
  onToggle: (k: LayerKey) => void
  width: number
  phone: boolean
  onZoomUrl: (from: string | null, to: string | null) => void
}) {
  const m = useMemo(() => dayModel(data), [data])
  const full = fullRange(m, range)
  const zoom = effectiveZoom(stack, full)
  const [t0, t1] = zoom ?? full
  const step = stepFor(detail, t1 - t0)
  const bs = useMemo(() => bucketize(m.mins, t0, t1, step), [m, t0, t1, step])
  const overviewBs = useMemo(() => bucketize(m.mins, full[0], full[1], 5), [m, full[0], full[1]]) // eslint-disable-line react-hooks/exhaustive-deps
  const fig = figures(m.mins, bs, t0, t1)
  const hasData = data.minute_detail === 'present' && m.mins.length > 0

  const push = (a: number, b: number) => setStack((s) => [...s, clampSpan(a, b, full)])
  /** A click on a bar: its range plus the margin; the range switch moves to 24 hours when that lies outside the waking window. */
  function zoomToBar(b: Bar) {
    const span = barZoom(b)
    if (range === 'waking' && !insideWaking(m, span)) onRange('24h')
    setStack((s) => [...s, span])
  }
  const bars = useMemo(() => dayBars(m), [m])
  const barView = barForZoom(bars, zoom)
  const workoutView = barView?.kind === 'workout' ? barView : null

  // Zones (D-A5): automatic (on exactly when the view is one workout); a tap holds for this view only. The tap
  // remembers which view it was made in and is dropped the moment the view differs: another workout, Back,
  // Whole day, a pan, another day or the range switch all return to automatic.
  const viewKey = `${data.date}|${range}|${zoom ? `${zoom[0]}-${zoom[1]}` : 'whole'}`
  const [tap, setTap] = useState<{ key: string; on: boolean } | null>(null)
  if (tap && tap.key !== viewKey) setTap(null)
  const hasZones = m.zones !== null
  const zonesOn = hasZones && zonesShown(workoutView !== null, tap && tap.key === viewKey ? tap.on : null)
  const zonesCtl: ZonesControl = hasZones ? { on: zonesOn, onToggle: () => setTap({ key: viewKey, on: !zonesOn }) } : null

  // The URL follows the zoom (replace).
  const urlFrom = zoom ? hhmm(zoom[0]) : null
  const urlTo = zoom ? hhmm(zoom[1]) : null
  useEffect(() => {
    onZoomUrl(urlFrom, urlTo)
  }, [urlFrom, urlTo]) // eslint-disable-line react-hooks/exhaustive-deps
  function onKeyZoom(k: 'in' | 'out' | 'left' | 'right') {
    if (k === 'in') {
      if (t1 - t0 > 5) setStack((s) => [...s, zoomIn([t0, t1])])
    } else if (k === 'out') setStack((s) => s.slice(0, -1))
    else if (zoom) setStack((s) => [...s.slice(0, -1), pan(zoom, k === 'left' ? -1 : 1, full)])
  }

  const synced = isToday && data.last_synced ? formatClockAt(data.last_synced) : null
  const note = dipsNote(m.dips)

  return (
    <div aria-busy={busy} className={busy ? 'opacity-70' : undefined}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label="Time range" className={SEG}>
          <button type="button" aria-pressed={range === 'waking'} className={segOn(range === 'waking')} onClick={() => onRange('waking')}>
            Waking hours
          </button>
          <button type="button" aria-pressed={range === '24h'} className={segOn(range === '24h')} onClick={() => onRange('24h')}>
            24 hours
          </button>
        </div>
        <div role="group" aria-label="Detail" className={SEG}>
          {(
            [
              ['auto', 'Auto'],
              ['1', '1 min'],
              ['5', '5 min'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={detail === k} className={segOn(detail === k)} onClick={() => onDetail(k)}>
              {label}
            </button>
          ))}
        </div>
        {hasData && (
          <>
            <span className="text-sm text-fg-muted" data-testid="hr-zoom-text">
              {zoom ? (
                <>
                  Zoomed: <b className="font-semibold text-fg">{barView ? barText(barView) : rangeText(t0, t1)}</b> · {step === 1 ? 'every minute' : '5-minute averages'}
                </>
              ) : step === 1 ? (
                'Every minute'
              ) : (
                '5-minute averages'
              )}
            </span>
            {zoom && (
              <button type="button" className="min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2" onClick={() => setStack((s) => s.slice(0, -1))}>
                Zoom out
              </button>
            )}
            {zoom && stack.length > 1 && (
              <button type="button" className="min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2" onClick={() => setStack([])}>
                Whole day
              </button>
            )}
            {phone && <LayersButton layers={layers} onToggle={onToggle} zones={zonesCtl} />}
          </>
        )}
      </div>

      {!hasData ? (
        <EmptyState title={data.minute_detail === 'freed' ? 'No minute-by-minute heart rate for this day (minute detail was freed).' : 'No minute-by-minute heart rate for this day.'} icon="clock" />
      ) : (
        <>
          <dl className="m-0 mb-3 flex flex-wrap gap-x-6 gap-y-2" data-testid="hr-figures">
            {fig ? (
              <>
                <Figure label="Average" value={String(Math.round(fig.avg))} small="bpm" />
                <Figure label="Lowest" value={String(Math.round(fig.low.a))} small={`at ${clockMin(fig.low.start)}`} />
                <Figure label="Highest" value={String(Math.round(fig.high.a))} small={`at ${clockMin(fig.high.start)}`} />
              </>
            ) : (
              <Figure label="Average" value="—" />
            )}
            {m.rhr !== null && <Figure label="Resting" value={String(m.rhr)} small="bpm" />}
          </dl>
          <HeartRateChart
            m={m}
            bs={bs}
            t0={t0}
            t1={t1}
            step={step}
            layers={layers}
            width={width}
            phone={phone}
            summary={chartSummary(m, t0, t1, fig, layers, step)}
            zoomed={zoom !== null}
            zonesOn={zonesOn}
            workoutView={workoutView !== null}
            bars={bars}
            onBar={zoomToBar}
            onZoom={push}
            onKeyZoom={onKeyZoom}
            onReset={() => setStack([])}
          />
          <HeartRateOverview m={m} bs={overviewBs} full={full} zoom={zoom} layers={layers} width={width} phone={phone} bars={bars} onBar={zoomToBar} onPick={(s) => setStack([s])} />
          {!phone && <LayerChips layers={layers} onToggle={onToggle} zones={zonesCtl} />}
          {workoutView?.workout && <WorkoutPanel bar={workoutView.workout} day={data.date} zones={m.zones} narrow={phone || width < 640} />}
          <div className="mt-3 grid gap-1.5 text-[0.9375rem]" data-testid="hr-notes">
            {zonesOn && m.zones && (
              <p className="m-0 text-sm text-fg-muted" data-testid="hr-zones-note">
                Zones from your resting heart rate ({m.zones.resting} bpm) and a max of {m.zones.max} bpm ({MAX_SOURCE_WORDS[m.zones.max_source]}). Set your own in{' '}
                <Link to="/settings#sec-health" className="font-semibold text-main-text underline underline-offset-2">
                  Settings
                </Link>
                .
              </p>
            )}
            {layers.dip &&
              (note ? (
                <p className="m-0">
                  <b className="font-semibold text-hrv-text">Dips while awake:</b> {note}. <span className="text-fg-muted">A dip can mean sleepy, sitting still or just calm.</span>
                </p>
              ) : (
                <p className="m-0 text-fg-muted">No clear dips while awake on this day.</p>
              ))}
            {layers.quiet && m.quiet && (
              <p className="m-0">
                <b className="font-semibold text-hrv-text">Quietest stretch while awake:</b> {rangeText(m.quiet.s, m.quiet.e)}, about {Math.round(m.quiet.avg)} bpm.{' '}
                <span className="text-fg-muted">A low stretch can mean sleepy, sitting still or just calm.</span>
              </p>
            )}
            {synced && (
              <p className="m-0 text-sm text-fg-muted" data-testid="hr-updated">
                Updated at {synced}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
