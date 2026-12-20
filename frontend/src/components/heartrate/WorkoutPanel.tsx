/* The workout panel (0.13.x, D-A4 / RA-05, design option B · List): shown under the heart-rate chart while the
   view is exactly one workout. Name, icon, date and times; the figures on the left; one row per zone on the right
   with zone 5 on top (name and bpm range, a bar in the zone's colour scaled to the longest zone, minutes and %).
   Everything comes with the day's query, so it renders with the page and nothing shifts.
   Too little heart rate (under 75% of the workout's minutes, or no zones): a note, and Google's own summary. */

import type { HeartRateZones } from '../../lib/api'
import { formatDay } from '../../lib/dates'
import { formatDuration } from '../../lib/duration'
import { formatNumber } from '../../lib/format'
import { WorkoutIcon } from '../activity/Workouts'
import { type WorkoutBar, ZONE_NUMBERS, paceText, rangeText, zoneColor } from './hrModel'

/** Under this share of the workout's minutes with a reading, the zone times can't be trusted. */
export const MIN_COVERAGE = 0.75

const GOOGLE_ZONES = [
  ['peak', 'Peak'],
  ['vigorous', 'Vigorous'],
  ['moderate', 'Moderate'],
  ['light', 'Light'],
] as const

function Fig({ label, value, small, tile }: { label: string; value: string; small?: string; tile?: boolean }) {
  return (
    <div className={tile ? 'flex flex-col justify-center rounded-card-sm bg-surface-2 px-3 py-2' : undefined}>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="m-0 whitespace-nowrap font-heading text-lg font-bold tabular-nums">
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

export function WorkoutPanel({ bar, day, zones, narrow }: { bar: WorkoutBar; day: string; zones: HeartRateZones | null; narrow: boolean }) {
  const { hr, extras } = bar
  const minutes = bar.e - bar.s
  const partial = !hr || hr.coverage < MIN_COVERAGE || !hr.zone_minutes || !zones
  const zoneMinutes = !partial ? hr!.zone_minutes : null
  const google = extras?.google_zone_minutes ?? null
  const googleAvg = extras?.google_avg_hr ?? null

  // Zone rows, Z5 first; bars scaled to the longest zone, % of the minutes counted.
  const total = zoneMinutes && hr ? zoneMinutes.reduce((a, b) => a + b, 0) + (hr.below_minutes ?? 0) : 0
  const longest = zoneMinutes ? Math.max(1, ...zoneMinutes) : 1

  const icon = { id: bar.id ?? '', start_time: '', end_time: '', exercise_type: bar.type, display_name: bar.name, metrics_summary: null }

  const figures = (
    <dl
      className={
        // Wide: tiles (3 columns from a 700 px panel, else 2) that stretch to the zone list's height (under the header), so neither side has a gap.
        // Narrow: rows that wrap.
        narrow ? 'm-0 flex flex-wrap gap-x-6 gap-y-3' : 'm-0 grid flex-1 auto-rows-fr grid-cols-2 gap-2 @[700px]:grid-cols-3'
      }
      data-testid="wo-figures"
    >
      {partial ? (
        googleAvg !== null && <Fig tile={!narrow} label="Average" value={String(Math.round(googleAvg))} small="bpm" />
      ) : (
        <>
          <Fig tile={!narrow} label="Average" value={String(Math.round(hr!.avg))} small="bpm" />
          <Fig tile={!narrow} label="Highest" value={String(Math.round(hr!.max))} small="bpm" />
        </>
      )}
      <Fig tile={!narrow} label="Duration" value={formatDuration(minutes)} />
      {hr?.load != null && <Fig tile={!narrow} label="Heart load" value={formatNumber(Math.round(hr.load))} />}
      {extras?.distance_km != null && <Fig tile={!narrow} label="Distance" value={formatNumber(extras.distance_km, 1)} small="km" />}
      {extras?.pace_sec_per_km != null && <Fig tile={!narrow} label="Pace" value={paceText(extras.pace_sec_per_km)} small="/km" />}
      {extras?.calories != null && <Fig tile={!narrow} label="Calories" value={formatNumber(extras.calories)} small="kcal" />}
    </dl>
  )

  const zoneList = zoneMinutes && zones && hr ? (
    <div data-testid="wo-zones">
      <ol className="m-0 grid list-none gap-2 p-0" aria-label="Time in each heart-rate zone">
        {[...ZONE_NUMBERS].reverse().map((k) => {
          const mins = zoneMinutes[k - 1] ?? 0
          const [lo, hi] = zones.bounds[k - 1]
          return (
            <li key={k} data-testid={`wo-zone-${k}`} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 text-sm">
              <span>
                <b className="font-semibold">Zone {k}</b>
                <span className="block whitespace-nowrap text-fg-muted tabular-nums">
                  {lo}–{hi} bpm
                </span>
              </span>
              <span aria-hidden="true" className="relative h-3 rounded-full bg-track">
                <i className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(mins / longest) * 100}%`, background: zoneColor(k) }} />
              </span>
              <span className="text-right tabular-nums">
                <b className="block font-semibold">{mins} min</b>
                <span className="block text-fg-muted">{total > 0 ? Math.round((mins / total) * 100) : 0}%</span>
              </span>
            </li>
          )
        })}
      </ol>
      {(hr.below_minutes ?? 0) > 0 && (
        <p className="m-0 mt-2 text-sm text-fg-muted" data-testid="wo-below">
          Below Z1: {hr.below_minutes} min
        </p>
      )}
    </div>
  ) : null

  const googleList =
    partial ? (
      google && GOOGLE_ZONES.some(([k]) => google[k] != null) ? (
        <div data-testid="wo-google">
          <p className="m-0 mb-2 text-sm text-fg-muted">Google's own summary, in its 4 zones:</p>
          <ul className="m-0 grid list-none gap-1 p-0 text-sm">
            {GOOGLE_ZONES.map(([k, label]) => (
              <li key={k} className="flex justify-between gap-4 tabular-nums">
                <span>{label}</span>
                <b className="font-semibold">{google[k] != null ? `${Math.round(google[k]!)} min` : '—'}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null
    ) : null

  const header = (
    <header className="flex items-center gap-3">
      <WorkoutIcon workout={icon} />
      <div className="min-w-0">
        <h3 className="m-0 truncate font-heading text-[1.0625rem] font-bold">{bar.name}</h3>
        <p className="m-0 text-sm text-fg-muted tabular-nums">
          {formatDay(day)} · {rangeText(bar.s, bar.e)}
        </p>
      </div>
    </header>
  )
  const missing = partial && (
    <p className="m-0 text-sm font-semibold text-warn-text" data-testid="wo-missing">
      Heart rate is missing for part of this workout
    </p>
  )

  return (
    <section aria-label={`${bar.name} workout`} className="@container mt-4 rounded-card-sm border border-border p-4" data-testid="wo-panel">
      {narrow ? (
        <div className="grid gap-4">
          {header}
          {missing}
          {figures}
          {zoneList ?? googleList}
        </div>
      ) : (
        // Wide: header and figure tiles on the left, the zone list on the right, both the same height.
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-6" data-testid="wo-columns">
          <div className="flex min-w-0 flex-col gap-3">
            {header}
            {missing}
            {figures}
          </div>
          {zoneList ?? googleList}
        </div>
      )}
    </section>
  )
}
