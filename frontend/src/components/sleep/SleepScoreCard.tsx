/* Sleep score card (release 0.11, direction D): the five-part dial, one bar
   per part, the "most points lost" line with the earlier-bedtime notes (D11),
   and a link to Settings while the age group is the default. Driven by the
   selected night; shows a plain message when that night has no score. */

import { Link } from 'react-router'
import type { SleepQuality } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { growProps, useInnerMotion } from '../../lib/motion'
import { makePin } from '../../lib/pins'
import { Card, CardHead, EmptyState } from '../ui'
import { ScoreDial } from './ScoreDial'
import { ADULT_STANDARDS_NOTE, BAND_CLASS, PART_META, bedtimeNote, findPart, mostLost, mostLostLine } from './quality'

function PartBar({ quality, index }: { quality: SleepQuality; index: number }) {
  const meta = PART_META[index]
  const part = findPart(quality, meta.key)
  const grow = growProps(useInnerMotion(), index, 'x')
  const has = part != null && part.points != null
  return (
    <li className="grid grid-cols-[minmax(0,1.2fr)_minmax(60px,1fr)_3.5rem] items-center gap-x-2.5 border-b border-border py-[7px] last:border-b-0">
      <div className="min-w-0">
        <div className="text-[0.9375rem] leading-snug font-semibold">{meta.label}</div>
        <div className="text-sm text-fg-muted">{meta.desc}</div>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
        {has && (
          <i
            className={`block h-full rounded-full ${grow.className ?? ''}`}
            style={{ width: `${Math.max(0, Math.min(1, part.points! / part.max)) * 100}%`, background: meta.color, ...grow.style }}
          />
        )}
      </div>
      <div className="text-right font-heading font-bold tabular-nums">
        {has ? (
          <>
            {Math.round(part.points!)}
            <span className="font-normal text-fg-muted">/{part.max}</span>
          </>
        ) : (
          <span className="font-normal text-fg-muted" title="No data for this part. It's left out and the rest are rescaled.">
            —
          </span>
        )}
      </div>
    </li>
  )
}

export function SleepScoreCard({ date, quality }: { date: string | null; quality: SleepQuality | null | undefined }) {
  const title = date ? `Sleep score · ${formatDay(date)}` : 'Sleep score'
  if (!date || !quality || quality.score == null) {
    return (
      <Card as="article" aria-labelledby="score-h" className="h-full">
        <CardHead id="score-h" title={title} />
        <EmptyState title={date ? 'No score for this night' : 'Pick a night'}>
          {date
            ? 'Nights get a score when they have sleep stages and last at least 3 hours. Naps and older nights recorded without stages are left out.'
            : 'Tap a night to see how it scored.'}
        </EmptyState>
      </Card>
    )
  }
  const line = mostLostLine(quality)
  const note = bedtimeNote(quality)
  const showNote = note && mostLost(quality).includes('regularity')
  return (
    <Card as="article" aria-labelledby="score-h" className="h-full">
      <CardHead
        id="score-h"
        title={title}
        aside={
          quality.band && (
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-semibold ${BAND_CLASS[quality.band]}`}>{quality.band}</span>
          )
        }
        ask={makePin(
          `Sleep score · ${formatDay(date)}`,
          {
            night: date,
            score: quality.score,
            band: quality.band,
            ...Object.fromEntries(quality.parts.map((p) => [p.key, p.points == null ? null : `${Math.round(p.points)}/${p.max}`])),
          },
          { metric: 'sleep', range: date },
        )}
      />
      <p className="mt-0 mb-3.5 text-sm text-fg-muted">Our own score from 5 parts. Each measure is below, against its standard.</p>
      <div className="flex flex-wrap items-center gap-x-[22px] gap-y-4">
        <ScoreDial quality={quality} size={220} stroke={18} />
        <ul className="m-0 min-w-[240px] flex-1 list-none p-0" aria-label="Points kept per part">
          {PART_META.map((_, i) => (
            <PartBar key={PART_META[i].key} quality={quality} index={i} />
          ))}
        </ul>
      </div>
      <p className="mt-3.5 mb-1 text-[0.9375rem]">
        {line.lead}
        {line.parts.map((p, i) => (
          <span key={p.key}>
            {i > 0 && ', and '}
            <b>{p.label}</b> ({p.why})
          </span>
        ))}
        {line.parts.length > 0 && '.'}
      </p>
      {showNote && (
        <p
          className={`mt-2 mb-1 rounded-lg px-3 py-2 text-[0.9375rem] ${note.tone === 'good' ? 'bg-good-bg' : 'bg-warn-bg'}`}
          data-testid="bedtime-note"
        >
          <b className={note.tone === 'good' ? 'text-good-text' : 'text-warn-text'}>{note.title}</b> {note.body}
        </p>
      )}
      {quality.age_group_source === 'default' && (
        <p className="mt-2 mb-0 text-sm text-fg-muted">
          {ADULT_STANDARDS_NOTE} ·{' '}
          <Link to="/settings#sec-health" className="font-semibold text-main-text underline underline-offset-2">
            set your birth date
          </Link>
        </p>
      )}
    </Card>
  )
}
