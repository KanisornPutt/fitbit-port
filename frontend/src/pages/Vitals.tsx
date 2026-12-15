import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { AskAboutThis } from '../components/coach/AskAboutThis'
import { CountUp, Skeleton } from '../components/Motion'
import { Card, EmptyState, Masthead, Note, StatusPill, StoryHeadline, StorySkeleton } from '../components/ui'
import { HeartRateDayCard, heartRateDayQuery, useDay } from '../components/heartrate/HeartRateDayCard'
import { VitalChart } from '../components/vitals/VitalChart'
import { addDays } from '../components/vitals/chartMath'
import { InfoTip } from '../components/InfoTip'
import { type AnomalyFlag, type HrvQuality, type HrvTrend, type MetricSummary, fetchVitals } from '../lib/api'
import { HrvQualityNote } from '../components/HrvQualityNote'
import { EarlyWarningNote } from '../components/EarlyWarningNote'
import { formatShortDate, localDateKey } from '../lib/dates'
import { formatNumber, plural } from '../lib/format'
import { makePin, vitalValues } from '../lib/pins'
import {
  VITAL_STATUS_WORDS,
  nightsOutside,
  outsideWord,
  usualRange,
  vitalStatus,
  worseDirection,
} from '../lib/vitalStatus'

type VitalMeta = {
  label: string
  /** Lower-case name for sentences. */
  noun: string
  unit: string
  digits: number
  color: string
  band: string
  swatch: string
}

/* Metric colours where the palette has one (heart, HRV); ink/neutral tones
   for the three that don't, so they don't borrow another metric's colour. */
const VITALS: Record<string, VitalMeta> = {
  resting_heart_rate_bpm: {
    label: 'Resting heart rate',
    noun: 'resting heart rate',
    unit: 'bpm',
    digits: 0,
    color: 'var(--c-heart-text)',
    band: 'var(--band-heart)',
    swatch: 'var(--c-heart)',
  },
  heart_rate_variability_ms: {
    label: 'Heart rate variability',
    noun: 'HRV',
    unit: 'ms',
    digits: 0,
    color: 'var(--c-hrv-text)',
    band: 'var(--band-hrv)',
    swatch: 'var(--c-hrv)',
  },
  oxygen_saturation_avg_pct: {
    label: 'Blood oxygen (SpO2)',
    noun: 'SpO2',
    unit: '%',
    digits: 1,
    color: 'var(--ink-text)',
    band: 'var(--ink-tint)',
    swatch: 'var(--ink)',
  },
  respiratory_rate_breaths_per_min: {
    label: 'Breathing rate',
    noun: 'breathing rate',
    unit: 'breaths/min',
    digits: 1,
    color: 'var(--fg-muted)',
    band: 'var(--surface-2)',
    swatch: 'var(--fg-muted)',
  },
  skin_temp_nightly_celsius: {
    label: 'Skin temperature',
    noun: 'skin temperature',
    unit: '°C',
    digits: 1,
    color: 'var(--ink-text)',
    band: 'var(--ink-tint)',
    swatch: 'var(--ink)',
  },
}
const ORDER = Object.keys(VITALS)
const WINDOW_DAYS = 28

function metaFor(key: string): VitalMeta {
  return (
    VITALS[key] ?? {
      label: key,
      noun: key,
      unit: '',
      digits: 1,
      color: 'var(--fg-muted)',
      band: 'var(--surface-2)',
      swatch: 'var(--fg-muted)',
    }
  )
}

function listJoin(words: string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

const NUM_WORDS = ['no', 'one', 'two', 'three', 'four', 'five']
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Data-generated headline + lede (design-system.md, "Redesign direction"). */
function vitalsStory(
  keys: string[],
  flags: Record<string, AnomalyFlag>,
): { headline: ReactNode; lede: ReactNode } {
  const flagged = keys.filter((k) => vitalStatus(flags[k]) === 'red')
  const within = keys.filter((k) => vitalStatus(flags[k]) === 'green')
  const building = keys.filter((k) => vitalStatus(flags[k]) === 'muted')
  const rule = `A flag needs 2 nights in a row outside your usual range (shaded: your baseline ± ${Object.values(flags)[0]?.z_threshold ?? 2} SD); a single odd night isn't one.`

  if (flagged.length === 1) {
    const k = flagged[0]
    const n = flags[k].consecutive_count
    const dir = worseDirection(flags[k])
    return {
      headline: (
        <>
          Your <em>{metaFor(k).noun} has run {dir} its usual range</em> for {plural(n, 'night')}.
        </>
      ),
      lede: (
        <>
          {within.length > 0 && (
            <>
              {capitalise(listJoin(within.map((w) => metaFor(w).noun)))} {within.length === 1 ? 'is' : 'are'} within
              your usual range.{' '}
            </>
          )}
          {rule}
        </>
      ),
    }
  }
  if (flagged.length > 1) {
    return {
      headline: (
        <>
          <em>{capitalise(NUM_WORDS[flagged.length] ?? String(flagged.length))} vitals are outside</em> their usual
          range: {listJoin(flagged.map((k) => metaFor(k).noun))}.
        </>
      ),
      lede: (
        <>
          Several vitals shifting together is the pattern worth watching (for example before a cold). {rule}
        </>
      ),
    }
  }
  if (within.length === 0) {
    return {
      headline: (
        <>
          Your personal baselines are <em>still building</em>.
        </>
      ),
      lede: <>Each vital needs about a week of nights before it has a usual range to compare against.</>,
    }
  }
  return {
    headline: (
      <>
        All {NUM_WORDS[within.length] ?? within.length} vitals are <em>within your usual range</em>.
      </>
    ),
    lede: (
      <>
        {building.length > 0 && <>{capitalise(listJoin(building.map((k) => metaFor(k).noun)))} still building a baseline. </>}
        {rule}
      </>
    ),
  }
}

function Figure({
  label,
  value,
  unit,
  swatch,
  count,
}: {
  label: string
  value: string
  unit?: string
  swatch?: string
  /** A headline figure: counts up to this number (shown with `digits` decimals). */
  count?: { value: number | null | undefined; digits: number }
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-sm text-fg-muted">
        {swatch && <span aria-hidden="true" className="inline-block h-3 w-4 rounded-[3px] border border-rule" style={{ background: swatch }} />}
        {label}
      </dt>
      <dd className="m-0 font-heading text-lg font-bold whitespace-nowrap">
        {count && count.value != null && Number.isFinite(count.value) ? (
          <CountUp value={count.value} format={(n) => formatNumber(n, count.digits)} />
        ) : (
          value
        )}
        {unit && value !== '—' && <span className="ml-1 text-sm font-normal text-fg-muted">{unit}</span>}
      </dd>
    </div>
  )
}

/** Verdict from the 7-day line against the normal range. */
function hrvVerdict(t: HrvTrend): { text: string; below: boolean } | null {
  if (t.position === 'inside') return { text: 'Inside your normal range', below: false }
  if (t.position === 'above') return { text: 'Above your normal range', below: false }
  if (t.position === 'below')
    return { text: t.days_below > 0 ? `Below your normal range for ${plural(t.days_below, 'day')}` : 'Below your normal range', below: true }
  return null
}

const STEADINESS_WORDS: Record<HrvTrend['steadiness']['status'], string> = {
  steady: 'Steady',
  less_steady: 'Less steady than usual',
  not_enough_nights: 'Not enough nights yet',
  not_enough_history: 'Needs about a month of nights',
}

function HrvSteadiness({ s }: { s: HrvTrend['steadiness'] }) {
  const cv = s.cv_pct === null ? null : formatNumber(s.cv_pct, 1)
  const usual = s.usual_cv_pct_p80 === null ? null : formatNumber(s.usual_cv_pct_p80, 1)
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-2 text-[0.9375rem]" data-testid="hrv-steadiness">
      <span className="text-fg-muted">Steadiness:</span>
      <b className={s.status === 'less_steady' ? 'text-attention-text' : 'text-fg'}>{STEADINESS_WORDS[s.status]}</b>
      <InfoTip label="What steadiness means" align="end">
        HRV swinging more than usual often comes with stress, poor sleep or getting ill.
        {cv !== null && ` This week's night-to-night swing is ${cv}%${usual !== null ? `; yours is usually under ${usual}%` : ''}.`}
        {s.status === 'not_enough_nights' && ' Needs 5 of the last 7 nights.'}
        {s.status === 'not_enough_history' && ' Compared with your own last 60 days, once there are 30 nights.'}
      </InfoTip>
    </p>
  )
}

function VitalCard({
  metricKey,
  data,
  flag,
  start,
  end,
  wide,
  hrvTrend,
  hrvQuality,
  signalDates = [],
}: {
  metricKey: string
  data: MetricSummary
  flag: AnomalyFlag | undefined
  start: string
  end: string
  wide: boolean
  hrvTrend?: HrvTrend | null
  hrvQuality?: HrvQuality | null
  /** 0.12.2 REW-05: nights the early-warning signal was on, shaded behind the line. */
  signalDates?: string[]
}) {
  const meta = metaFor(metricKey)
  const status = vitalStatus(flag)
  const range = usualRange(flag)
  const direction = worseDirection(flag)
  const points = [...data.points].sort((a, b) => a.date.localeCompare(b.date))
  const streak = nightsOutside(flag)
  const outsideDates = points.slice(points.length - Math.min(streak, points.length)).map((p) => p.date)
  const latest = points[points.length - 1]
  const fmt = (v: number | null | undefined) => formatNumber(v, meta.digits)
  const headingId = `vital-${metricKey}`
  // HRV only: the 7-day line and the normal range replace the usual-range band.
  const useTrend = !!hrvTrend && hrvTrend.range_line.length > 1
  const verdict = hrvTrend ? hrvVerdict(hrvTrend) : null
  const normal = hrvTrend && hrvTrend.range_low_ms !== null && hrvTrend.range_high_ms !== null ? { low: hrvTrend.range_low_ms, high: hrvTrend.range_high_ms } : null
  const shownRange = hrvTrend ? normal : range

  const pill =
    status === 'red' ? (
      <StatusPill status="attention" icon={direction === 'below' ? 'down' : 'up'}>
        {outsideWord(flag)} · {plural(streak, 'night')}
      </StatusPill>
    ) : status === 'green' ? (
      <StatusPill status="good">{VITAL_STATUS_WORDS.green}</StatusPill>
    ) : (
      <StatusPill status="neutral" icon="clock">
        {VITAL_STATUS_WORDS.muted}
      </StatusPill>
    )

  return (
    <Card as="article" aria-labelledby={headingId} className={wide ? '@[704px]:col-span-2' : undefined} data-vital={metricKey}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={headingId} className="flex items-center gap-2 font-heading text-[1.25rem] leading-tight font-bold">
          <span aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: meta.swatch }} />
          {meta.label}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {pill}
          <AskAboutThis
            pin={makePin(
              `${meta.label} · ${fmt(latest?.value)} ${meta.unit}`,
              {
                latest: latest ? `${fmt(latest.value)} ${meta.unit} on ${latest.date}` : null,
                ...vitalValues(data, meta.unit, range, meta.digits),
                ...(hrvTrend && verdict ? { seven_day_trend: verdict.text, steadiness: STEADINESS_WORDS[hrvTrend.steadiness.status] } : {}),
                status: streak > 0 ? `${plural(streak, 'night')} ${direction} the usual range` : status === 'green' ? 'within the usual range' : null,
              },
              { metric: metricKey, range: `${start} to ${end}` },
            )}
          />
        </div>
      </div>
      <dl className={`mb-3 grid grid-cols-2 gap-x-5 gap-y-2 ${wide ? '@[512px]:grid-cols-4 @[512px]:max-w-[40rem]' : ''}`}>
        <Figure label={latest ? `Latest · ${formatShortDate(latest.date)}` : 'Latest'} value={fmt(latest?.value)} unit={meta.unit} count={{ value: latest?.value, digits: meta.digits }} />
        <Figure
          label="7-day avg"
          value={fmt(hrvTrend ? hrvTrend.avg_7d_ms : data.avg_7d)}
          unit={meta.unit}
          count={{ value: hrvTrend ? hrvTrend.avg_7d_ms : data.avg_7d, digits: meta.digits }}
        />
        <Figure label="28-day avg" value={fmt(data.avg_28d)} unit={meta.unit} />
        <Figure
          label={hrvTrend ? 'Normal range' : 'Usual range'}
          value={shownRange ? `${fmt(shownRange.low)}–${fmt(shownRange.high)}` : '—'}
          unit={meta.unit}
          swatch={shownRange ? meta.band : undefined}
        />
      </dl>
      {hrvTrend && (
        <div className="mb-3 grid gap-1.5" data-testid="hrv-trend-summary">
          {verdict && (
            <p className={`m-0 font-heading text-lg font-bold ${verdict.below ? 'text-attention-text' : 'text-fg'}`} data-testid="hrv-verdict">
              {verdict.text}
            </p>
          )}
          <HrvSteadiness s={hrvTrend.steadiness} />
        </div>
      )}
      {hrvTrend && <HrvQualityNote quality={hrvQuality} className="mb-3" />}
      {points.length === 0 ? (
        <EmptyState title="No nights synced yet">This chart fills in after your tracker's next sync.</EmptyState>
      ) : (
        <VitalChart
          points={points}
          start={start}
          end={end}
          unit={meta.unit}
          digits={meta.digits}
          color={meta.color}
          bandColor={meta.band}
          band={hrvTrend && useTrend ? null : range}
          trend={useTrend && hrvTrend ? { avg: hrvTrend.line, range: hrvTrend.range_line } : null}
          outsideDates={outsideDates}
          flagged={status === 'red'}
          direction={direction}
          signalDates={signalDates}
          ariaLabel={`${meta.label}, ${formatShortDate(start)} to ${formatShortDate(end)}. ${
            hrvTrend && verdict ? `${verdict.text}. ` : ''
          }${shownRange ? `${hrvTrend ? 'Normal' : 'Usual'} range ${fmt(shownRange.low)} to ${fmt(shownRange.high)} ${meta.unit}. ` : ''
          }${streak > 0 ? `Last ${plural(streak, 'night')} ${direction} the usual range.` : 'Latest night within the usual range.'}${
            signalDates.length ? ` Early-warning signal on ${plural(signalDates.length, 'night')}, shaded.` : ''
          }`}
        />
      )}
      {!range && points.length > 0 && (
        <div className="mt-2">
          <Note icon="clock">The usual range appears once there are enough nights to set a baseline.</Note>
        </div>
      )}
    </Card>
  )
}

export function Vitals() {
  const vq = useQuery({ queryKey: ['vitals'], queryFn: () => fetchVitals(WINDOW_DAYS) })
  // The heart-rate card's first load counts as the page's: everything lands together (no shift).
  const [hrDay, hrToday] = useDay()
  const hrq = useQuery(heartRateDayQuery(hrDay, hrDay === hrToday))
  const isLoading = vq.isLoading || hrq.isLoading
  const isError = vq.isError
  const data = isLoading ? undefined : vq.data

  const keys = data
    ? [...ORDER.filter((k) => k in data.metrics), ...Object.keys(data.metrics).filter((k) => !ORDER.includes(k))]
    : []
  // Flagged vitals lead; the rest keep their usual order.
  const sorted = data
    ? [...keys].sort((a, b) => Number(vitalStatus(data.anomaly_flags[b]) === 'red') - Number(vitalStatus(data.anomaly_flags[a]) === 'red'))
    : []
  const end = data
    ? keys.flatMap((k) => data.metrics[k].points.map((p) => p.date)).reduce((a, b) => (b > a ? b : a), localDateKey())
    : localDateKey()
  const start = addDays(end, -(WINDOW_DAYS - 1))
  const story = data ? vitalsStory(keys, data.anomaly_flags) : null
  const signalDates = Object.keys(data?.early_warning_days ?? {}).sort()

  return (
    <div>
      <Masthead
        kicker="Field notes · Vitals"
        title="Vitals"
        meta={
          <span>
            {WINDOW_DAYS} nights · {formatShortDate(start)} – {formatShortDate(end)}
          </span>
        }
      />
      {story ? <StoryHeadline coachPage="vitals" headline={story.headline} lede={story.lede} /> : isLoading && <StorySkeleton />}

      {data && <EarlyWarningNote warning={data.early_warning} className="mb-5 @[704px]:mb-6" />}
      {!isLoading && <HeartRateDayCard />}

      {isLoading && (
        <div className="grid gap-5 @[704px]:grid-cols-2 @[704px]:gap-6">
          <p className="sr-only" role="status">
            Loading vitals…
          </p>
          {/* The heart-rate card's place (it's about this tall at full width). */}
          <Skeleton className="h-[48rem] @[704px]:col-span-2 @[704px]:h-[49.5rem]" />
          <Skeleton className="h-80 @[704px]:col-span-2" />
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      )}
      {isError && (
        <div>
          <EmptyState title="Couldn't load vitals" icon="alert">
            The local server didn't answer. Check it's running, then reload.
          </EmptyState>
        </div>
      )}

      {data && (
        <div className="grid gap-5 @[704px]:grid-cols-2 @[704px]:gap-6">
          {sorted.map((k, i) => (
            <VitalCard
              key={k}
              metricKey={k}
              data={data.metrics[k]}
              flag={data.anomaly_flags[k]}
              start={start}
              end={end}
              // An odd count would leave an orphan in the 2-column grid: the lead card spans both.
              hrvTrend={k === 'heart_rate_variability_ms' ? data.hrv_trend : null}
              hrvQuality={k === 'heart_rate_variability_ms' ? data.hrv_quality : null}
              signalDates={signalDates}
              wide={sorted.length % 2 === 1 && i === 0}
            />
          ))}
        </div>
      )}
    </div>
  )
}
