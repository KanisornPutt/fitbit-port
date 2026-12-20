import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { HeartRateZones } from '../../lib/api'
import { WorkoutPanel } from './WorkoutPanel'
import type { WorkoutBar } from './hrModel'

const zones: HeartRateZones = {
  bounds: [
    [120, 133],
    [133, 146],
    [146, 159],
    [159, 172],
    [172, 185],
  ],
  resting: 55,
  resting_date: '2026-12-10',
  max: 185,
  max_source: 'age',
}

const run: WorkoutBar = {
  s: 1080,
  e: 1120,
  name: 'Evening run',
  id: 'w1',
  type: 'RUNNING',
  hr: { avg: 150, max: 175, zone_minutes: [5, 8, 12, 10, 4], below_minutes: 1, coverage: 1 },
  extras: { distance_km: 5.2, pace_sec_per_km: 330, calories: 410, google_avg_hr: 149, google_zone_minutes: { light: 3, moderate: 10, vigorous: 20, peak: 7 } },
}

const show = (bar: WorkoutBar, narrow = false) => render(<WorkoutPanel bar={bar} day="2026-12-10" zones={zones} narrow={narrow} />)

describe('WorkoutPanel (RA-05, design option B)', () => {
  it('shows name, date and times, then the figures with the extras', () => {
    show(run)
    expect(screen.getByRole('heading', { name: 'Evening run' })).toBeInTheDocument()
    expect(screen.getByText(/Thu, Dec 10 · 6:00–6:40 PM/)).toBeInTheDocument()
    const f = within(screen.getByTestId('wo-figures'))
    expect(f.getAllByText(/^(Average|Highest|Duration|Distance|Pace|Calories)$/).map((n) => n.textContent)).toEqual(['Average', 'Highest', 'Duration', 'Distance', 'Pace', 'Calories'])
    expect(f.getByText('Average').nextSibling).toHaveTextContent('150 bpm')
    expect(f.getByText('Highest').nextSibling).toHaveTextContent('175 bpm')
    expect(f.getByText('Duration').nextSibling).toHaveTextContent('40m')
    expect(f.getByText('Distance').nextSibling).toHaveTextContent('5.2 km')
    expect(f.getByText('Pace').nextSibling).toHaveTextContent('5:30 /km')
    expect(f.getByText('Calories').nextSibling).toHaveTextContent('410 kcal')
    expect(screen.queryByTestId('wo-missing')).not.toBeInTheDocument()
  })

  it('leaves out distance, pace and calories when Google gave none', () => {
    show({ ...run, extras: null })
    const f = within(screen.getByTestId('wo-figures'))
    expect(f.queryByText('Distance')).not.toBeInTheDocument()
    expect(f.queryByText('Pace')).not.toBeInTheDocument()
    expect(f.queryByText('Calories')).not.toBeInTheDocument()
  })

  it('lists zones with Z5 on top: bpm range, minutes and share; "Below Z1" under it', () => {
    show(run)
    const rows = within(screen.getByTestId('wo-zones')).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['wo-zone-5', 'wo-zone-4', 'wo-zone-3', 'wo-zone-2', 'wo-zone-1'])
    expect(rows[0]).toHaveTextContent('Zone 5172–185 bpm4 min10%') // 4 of 40 counted minutes
    expect(rows[2]).toHaveTextContent('12 min30%')
    // the bar is scaled to the longest zone (12 min = full width)
    expect((rows[2].querySelector('i') as HTMLElement).style.width).toBe('100%')
    expect((rows[0].querySelector('i') as HTMLElement).style.width).toBe(`${(4 / 12) * 100}%`.replace(/(\.\d{4})\d+/, '$1'))
    expect(screen.getByTestId('wo-below')).toHaveTextContent('Below Z1: 1 min')
  })

  it('has no "Below Z1" line when there is none', () => {
    show({ ...run, hr: { ...run.hr!, below_minutes: 0 } })
    expect(screen.queryByTestId('wo-below')).not.toBeInTheDocument()
  })

  it('stacks the figures and zones when narrow', () => {
    const { unmount } = show(run, true)
    expect(screen.queryByTestId('wo-columns')).not.toBeInTheDocument()
    unmount()
    show(run, false)
    // Wide: two columns, the header and figure tiles on the left.
    const cols = screen.getByTestId('wo-columns')
    expect(cols.firstElementChild).toContainElement(screen.getByRole('heading', { name: 'Evening run' }))
    expect(cols.firstElementChild).toContainElement(screen.getByTestId('wo-figures'))
  })

  it('missing heart rate (coverage under 75%): says so and shows Google\'s summary instead', () => {
    show({ ...run, hr: { ...run.hr!, coverage: 0.6 } })
    expect(screen.getByTestId('wo-missing')).toHaveTextContent('Heart rate is missing for part of this workout')
    expect(screen.queryByTestId('wo-zones')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('wo-figures')).getByText('Average').nextSibling).toHaveTextContent('149 bpm')
    expect(within(screen.getByTestId('wo-figures')).queryByText('Highest')).not.toBeInTheDocument()
    const g = within(screen.getByTestId('wo-google'))
    expect(g.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Peak7 min', 'Vigorous20 min', 'Moderate10 min', 'Light3 min'])
  })

  it('no zone minutes (null) or no heart rate at all: same note', () => {
    const { unmount } = show({ ...run, hr: { ...run.hr!, zone_minutes: null } })
    expect(screen.getByTestId('wo-missing')).toBeInTheDocument()
    expect(screen.getByTestId('wo-google')).toBeInTheDocument()
    unmount()
    show({ ...run, hr: null, extras: null })
    expect(screen.getByTestId('wo-missing')).toBeInTheDocument()
    expect(screen.queryByTestId('wo-google')).not.toBeInTheDocument()
    expect(screen.getByText('Duration')).toBeInTheDocument()
  })
  it('adds the workout\'s heart load as one more figure when it has one', () => {
    show({ ...run, hr: { ...run.hr!, load: 63.4 } })
    const f = within(screen.getByTestId('wo-figures'))
    expect(f.getByText('Heart load').nextSibling).toHaveTextContent('63')
  })

  it('leaves heart load out when it is null or missing', () => {
    show({ ...run, hr: { ...run.hr!, load: null } })
    expect(screen.queryByText('Heart load')).not.toBeInTheDocument()
  })
})
