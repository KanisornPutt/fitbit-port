/* "Against the standard / usual" (was "How the night went") (release 0.11, direction D, round-4 sizes): every
   measure of the selected night against its standard (good zone, not-good
   zone) or against your own usual, grouped by score part, with a last group
   "Also from this night · not scored". Groups flow in columns at least 360px
   wide. Measures the backend didn't send, or sent without a value, show "—". */

import type { SleepMeasure, SleepQuality } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { InfoTip } from '../InfoTip'
import { Card, CardHead } from '../ui'
import { PART_META, findPart, formatMeasureValue, measureSource, measuresOf, trackPct, verdictClass } from './quality'

/** A thin track: good zone, hatched not-good zone, your usual, and a dot for this night. */
export function RangeTrack({ m }: { m: SleepMeasure }) {
  const dom = m.domain ?? null
  if (!dom || m.value == null) return null
  const p = (v: number) => trackPct(v, dom) ?? 0
  return (
    <div aria-hidden="true" data-testid="track" className="relative h-[9px] rounded-full bg-track">
      {m.good && (
        <div
          className="absolute inset-y-0 rounded-full"
          style={{ left: `${p(m.good[0])}%`, width: `${p(m.good[1]) - p(m.good[0])}%`, background: 'color-mix(in srgb, var(--good) 45%, transparent)' }}
        />
      )}
      {m.bad && (
        <div
          className="absolute inset-y-0 rounded-full"
          style={{
            left: `${p(m.bad[0])}%`,
            width: `${p(m.bad[1]) - p(m.bad[0])}%`,
            background: 'repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink-text) 40%, transparent) 0 3px, transparent 3px 6px)',
          }}
        />
      )}
      {m.usual != null && <div className="absolute -top-[3px] -bottom-[3px] w-0.5 bg-fg-muted" style={{ left: `calc(${p(m.usual)}% - 1px)` }} />}
      <div
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-fg"
        style={{ left: `${p(m.value)}%` }}
      />
    </div>
  )
}

function Row({ m }: { m: SleepMeasure }) {
  const src = measureSource(m)
  const vc = verdictClass(m.verdict)
  return (
    <div className="grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1.5 border-b border-border py-2 last:border-b-0">
      <div className="text-[0.9375rem] leading-[1.3] font-semibold">
        {m.label}
        {src && <span className="mt-px block text-[0.8125rem] font-normal text-fg-muted">{src}</span>}
      </div>
      <div className="flex items-center gap-2 font-heading text-[1.0625rem] font-bold whitespace-nowrap tabular-nums">
        {formatMeasureValue(m)}
        {m.verdict && vc && <span className={`rounded-full px-2 py-px text-[0.8125rem] font-semibold ${vc}`}>{m.verdict}</span>}
        {src && (
          <InfoTip label={`What ${m.label} is judged against`} align="end">
            {m.source === 'usual' ? 'Judged against your own usual. ' : m.source === 'standard' ? 'Judged against the National Sleep Foundation standard. ' : ''}
            {src}
          </InfoTip>
        )}
      </div>
      <div className="col-span-full pt-0.5">
        <RangeTrack m={m} />
      </div>
    </div>
  )
}

function Group({ title, swatch, points, note, measures }: { title: string; swatch: string; points?: string; note?: string; measures: SleepMeasure[] }) {
  if (!measures.length) return null
  return (
    <section className="mb-8 break-inside-avoid" aria-label={title}>
      <div className="flex items-baseline justify-between border-b-2 border-rule pb-1">
        <h3 className="m-0 font-heading text-lg font-bold">
          <i aria-hidden="true" className="mr-[7px] inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: swatch }} />
          {title}
        </h3>
        {points && <span className="font-heading text-base font-bold tabular-nums">{points}</span>}
        {note && <span className="text-sm text-fg-muted">{note}</span>}
      </div>
      {measures.map((m) => (
        <Row key={m.key} m={m} />
      ))}
    </section>
  )
}

export function HowTheNightWent({ date, quality }: { date: string | null; quality: SleepQuality | null | undefined }) {
  if (!date || !quality) return null
  const unscored = measuresOf(quality, 'unscored')
  return (
    <Card as="article" aria-labelledby="night-went-h" className="mb-6">
      <CardHead
        id="night-went-h"
        title="Against the standard / usual"
        aside={
          <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[0.8125rem]">
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: 'color-mix(in srgb, var(--good) 45%, transparent)' }} />
              Good zone
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-[3px]"
                style={{ background: 'repeating-linear-gradient(135deg, var(--ink-text) 0 2px, transparent 2px 4px)' }}
              />
              Not good
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden="true" className="inline-block h-2.5 w-0.5 bg-fg-muted" />
              Your usual
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full bg-fg" />
              This night
            </span>
          </span>
        }
      />
      <p className="mt-0 mb-3.5 text-sm text-fg-muted">
        {formatDay(date)}: each measure against its standard (National Sleep Foundation, by age group) or your own usual.
      </p>
      <div className="[column-gap:36px] [columns:360px]">
        {PART_META.map((meta) => {
          const part = findPart(quality, meta.key)
          const ms = measuresOf(quality, meta.key)
          if (!ms.length && !part) return null
          return (
            <Group
              key={meta.key}
              title={meta.label}
              swatch={meta.color}
              points={part?.points != null ? `${Math.round(part.points)} / ${part.max}` : undefined}
              note={part?.points == null ? 'no data' : undefined}
              measures={ms}
            />
          )
        })}
        <Group title="Also from this night" swatch="var(--rule)" note="not scored" measures={unscored} />
      </div>
    </Card>
  )
}
