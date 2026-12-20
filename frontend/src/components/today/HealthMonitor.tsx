/* Health monitor: RHR and HRV vs. your usual range. The flag is FR-013's
   anomaly flag (the same one Vitals uses, via lib/vitalStatus), shown with an
   icon and words, never colour alone. "Usual" is the same band Vitals shades
   (lib/vitalStatus usualRange: baseline mean ± the flag's z threshold × SD);
   flagged nights are marked on a 28-day chart. */

import { EarlyWarningNote } from '../EarlyWarningNote'
import { CountUp } from '../Motion'
import { TrendChart } from '../Chart'
import type { AnomalyFlag, EarlyWarning, MetricSummary } from '../../lib/api'
import type { MetricKey } from '../../lib/chart'
import { formatNumber, plural } from '../../lib/format'
import { makePin, vitalValues } from '../../lib/pins'
import { VITAL_STATUS_WORDS, outsideWord, usualRange, vitalStatus, worseDirection } from '../../lib/vitalStatus'
import { Card, CardHead, CardTitleLink, EmptyState, StatusPill } from '../ui'

type VitalMeta = { key: string; label: string; unit: string; metric: MetricKey }

const HEALTH_VITALS: VitalMeta[] = [
  { key: 'resting_heart_rate_bpm', label: 'Resting heart rate', unit: 'bpm', metric: 'heart' },
  { key: 'heart_rate_variability_ms', label: 'Heart rate variability', unit: 'ms', metric: 'hrv' },
]

export function VitalPill({ flag }: { flag: AnomalyFlag | undefined }) {
  const status = vitalStatus(flag)
  if (status === 'muted') return <StatusPill status="info">{VITAL_STATUS_WORDS.muted}</StatusPill>
  if (status === 'red' && flag) {
    return (
      <StatusPill status="attention" icon={worseDirection(flag) === 'below' ? 'down' : 'up'}>
        {`${outsideWord(flag)} · ${plural(flag.consecutive_count, 'night')}`}
      </StatusPill>
    )
  }
  return <StatusPill status="good">{VITAL_STATUS_WORDS.green}</StatusPill>
}

function VitalRow({ meta, data, flag }: { meta: VitalMeta; data: MetricSummary | undefined; flag: AnomalyFlag | undefined }) {
  const range = usualRange(flag)
  const flaggedDates = new Set(
    flag?.flagged && data ? data.points.slice(-flag.consecutive_count).map((p) => p.date) : [],
  )
  const points = data?.points.map((p) => ({ date: p.date, value: p.value })) ?? []
  return (
    <div className="border-t border-border py-4 first:border-0 first:pt-0 last:pb-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="flex items-center gap-2 font-heading text-[1.0625rem] font-bold">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: `var(--c-${meta.metric})` }} />
          {meta.label}
        </h3>
        <VitalPill flag={flag} />
      </div>
      <div className="mt-1 mb-1.5 flex max-w-[420px] flex-wrap gap-x-[22px] gap-y-1 text-sm text-fg-muted">
        <div className="flex items-baseline gap-1.5">
          Latest <b className="font-heading text-lg text-fg tabular-nums">{data?.latest != null ? <CountUp value={data.latest} format={(n) => formatNumber(n)} /> : formatNumber(data?.latest)} {meta.unit}</b>
        </div>
        <div className="flex items-baseline gap-1.5">
          7-day avg <b className="font-heading text-lg text-fg tabular-nums">{formatNumber(data?.avg_7d)} {meta.unit}</b>
        </div>
        {range && (
          <div className="flex items-baseline gap-1.5">
            Usual{' '}
            <span className="rounded px-1 text-fg" style={{ background: `var(--band-${meta.metric})` }}>
              shaded
            </span>{' '}
            <b className="font-heading text-lg text-fg tabular-nums">
              {formatNumber(range.low)}–{formatNumber(range.high)}
            </b>
          </div>
        )}
      </div>
      {points.length > 1 ? (
        <TrendChart
          data={points}
          series={[{ key: 'value', label: meta.label, metric: meta.metric }]}
          unit={meta.unit}
          ariaLabel={`${meta.label}, past ${points.length} days${range ? ', with your usual range shaded' : ''}${flaggedDates.size ? `; the last ${plural(flaggedDates.size, 'night')} flagged ${outsideWord(flag).toLowerCase()}` : ''}`}
          band={range ? { from: range.low, to: range.high, label: 'usual', metric: meta.metric } : undefined}
          highlight={(p) => flaggedDates.has(p.date)}
          aspect={2.4}
          minHeight={160}
          maxHeight={240}
          xFormat="date"
        />
      ) : (
        <p className="m-0 text-sm text-fg-muted">Not enough readings to chart yet.</p>
      )}
    </div>
  )
}

export function HealthMonitor({
  vitals,
  flags,
  earlyWarning = null,
}: {
  vitals: Record<string, MetricSummary> | undefined
  flags: Record<string, AnomalyFlag> | undefined
  /** 0.12.2 REW-04: shown at the top of the card when on. */
  earlyWarning?: EarlyWarning | null
}) {
  const any = HEALTH_VITALS.some((m) => vitals?.[m.key]?.latest != null)
  return (
    <Card as="article" aria-labelledby="hm-h">
      <CardHead
        id="hm-h"
        title={<CardTitleLink to="/vitals" page="Vitals" testId="hm-title">Health monitor</CardTitleLink>}
        aside="vs. your usual range"
        ask={
          any
            ? makePin(
                'Health monitor · RHR and HRV',
                Object.fromEntries(
                  HEALTH_VITALS.map((m) => [
                    m.label,
                    Object.entries(vitalValues(vitals?.[m.key], m.unit, usualRange(flags?.[m.key])))
                      .filter(([, v]) => v)
                      .map(([k, v]) => `${k.replace('_', ' ')} ${v}`)
                      .join(', ') + (flags?.[m.key]?.flagged ? ', outside the usual range' : ''),
                  ]),
                ),
                { metric: 'heart_rate,hrv', range: 'latest synced night' },
              )
            : undefined
        }
      />
      <EarlyWarningNote warning={earlyWarning} linkToVitals className="mb-4" />
      {!any ? (
        <EmptyState title="No heart readings yet">Resting heart rate and HRV appear here after a synced night.</EmptyState>
      ) : (
        // Stacked in a narrow card; side by side (landscape) once the card is
        // wide, e.g. full width at the bottom of Today on big screens.
        <div className="@container">
          <div className="grid @[720px]:grid-cols-2 @[720px]:gap-x-10 @[720px]:[&>*]:border-t-0 @[720px]:[&>*]:py-0 @[720px]:[&>*+*]:border-l @[720px]:[&>*+*]:pl-10">
            {HEALTH_VITALS.map((m) => (
              <VitalRow key={m.key} meta={m} data={vitals?.[m.key]} flag={flags?.[m.key]} />
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}
