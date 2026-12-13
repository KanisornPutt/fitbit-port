import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { NightHrv, SleepSummary } from '../../lib/api'
import { HrvNightNote, ThroughTheNight, hrvFigures } from './OvernightHrv'

const seg = (start: string, end: string, stage = 'LIGHT') => ({ start, end, stage })
const hrv = (over: Partial<NightHrv> = {}): NightHrv => ({
  coverage: 0.97,
  low_quality: false,
  samples: [
    ['2026-12-02T00:00:00+07:00', 40],
    ['2026-12-02T00:05:00+07:00', 60],
    ['2026-12-02T00:10:00+07:00', 50],
  ],
  nightly_ms: 50,
  range: { low: 45, high: 55 },
  ...over,
})
const main = (h: NightHrv | null) =>
  ({
    id: 'a', start_time: '2026-12-01T23:00:00+07:00', end_time: '2026-12-02T07:00:00+07:00', night_date: '2026-12-02',
    type: 'STAGES', duration_minutes: 480, asleep_minutes: 450, stage_minutes: { LIGHT: 450 },
    segments: [seg('2026-12-01T23:00:00+07:00', '2026-12-02T07:00:00+07:00')], time_to_bed: null, time_in_bed_minutes: 480, hrv: h,
  }) as unknown as SleepSummary

describe('Through the night (RH-05)', () => {
  it('figures: range and when HRV peaked', () => {
    expect(hrvFigures(hrv())).toEqual({ low: 40, high: 60, peakAt: '2026-12-02T00:05:00+07:00' })
    expect(hrvFigures(hrv({ samples: [] }))).toBeNull()
  })

  it('shows the stage timeline and the HRV curve for a night with readings', () => {
    render(<ThroughTheNight night={{ date: '2026-12-02', main: main(hrv()), naps: [] }} />)
    expect(screen.getByTestId('through-the-night')).toBeInTheDocument()
    expect(screen.getByTestId('overnight-hrv')).toHaveTextContent('97%')
    expect(screen.getByRole('img', { name: /Overnight HRV, 40 to 60 ms, 3 readings/ })).toBeInTheDocument()
  })

  it('shows only the timeline when the night has no readings, and nothing without a night', () => {
    const { rerender } = render(<ThroughTheNight night={{ date: '2026-12-02', main: main(null), naps: [] }} />)
    expect(screen.getByTestId('through-the-night')).toBeInTheDocument()
    expect(screen.queryByTestId('overnight-hrv')).toBeNull()
    rerender(<ThroughTheNight night={undefined} />)
    expect(screen.queryByTestId('through-the-night')).toBeNull()
  })

  it('explains a low-quality night', () => {
    render(<HrvNightNote hrv={hrv({ coverage: 0.25, low_quality: true })} />)
    expect(screen.getByText(/covered only 25% of this night/)).toBeInTheDocument()
  })
})

const nap = (id: string, start: string, end: string, hr: [string, number][] | null = null) =>
  ({
    id, start_time: start, end_time: end, night_date: start.slice(0, 10), type: 'STAGES',
    duration_minutes: 22, asleep_minutes: 20, stage_minutes: { LIGHT: 20 },
    segments: [seg(start, end)], time_to_bed: null, time_in_bed_minutes: 22, hrv: null, heart_rate: hr,
  }) as unknown as SleepSummary

const napHr: [string, number][] = [
  ['2026-12-02T14:10', 62],
  ['2026-12-02T14:11', 58],
  ['2026-12-02T14:12', 60],
]

describe('Through the night: naps (RN-06)', () => {
  it('has no switch on a day without naps', () => {
    render(<ThroughTheNight night={{ date: '2026-12-02', main: main(hrv()), naps: [] }} />)
    expect(screen.queryByRole('group', { name: 'Show the night or a nap' })).toBeNull()
  })

  it('switches to a nap: its timeline and heart-rate curve, then back to the night', () => {
    const later = nap('n2', '2026-12-02T17:00:00+07:00', '2026-12-02T17:20:00+07:00')
    const first = nap('n1', '2026-12-02T14:10:00+07:00', '2026-12-02T14:32:00+07:00', napHr)
    render(<ThroughTheNight night={{ date: '2026-12-02', main: main(hrv()), naps: [later, first] }} />)
    const buttons = screen.getAllByRole('button').map((b) => b.textContent)
    expect(buttons).toEqual(['Night', 'Nap 2:10 PM', 'Nap 5:00 PM'])
    expect(screen.getByRole('button', { name: 'Night' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Nap 2:10 PM' }))
    expect(screen.getByRole('heading', { name: 'During the nap' })).toBeInTheDocument()
    expect(screen.getByTestId('nap-view')).toBeInTheDocument()
    expect(screen.queryByTestId('overnight-hrv')).toBeNull()
    expect(screen.getByRole('img', { name: /Heart rate during the nap, 58 to 62 bpm, 3 readings/ })).toBeInTheDocument()
    expect(screen.getByTestId('nap-heart-rate')).toHaveTextContent("HRV isn't measured during naps")

    fireEvent.click(screen.getByRole('button', { name: 'Nap 5:00 PM' }))
    expect(screen.getByText('No heart-rate readings for this nap.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Night' }))
    expect(screen.getByRole('heading', { name: 'Through the night' })).toBeInTheDocument()
    expect(screen.getByTestId('overnight-hrv')).toBeInTheDocument()
  })

  it('goes back to the night when another day is picked', () => {
    const n = nap('n1', '2026-12-02T14:10:00+07:00', '2026-12-02T14:32:00+07:00', napHr)
    const { rerender } = render(<ThroughTheNight night={{ date: '2026-12-02', main: main(hrv()), naps: [n] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Nap 2:10 PM' }))
    expect(screen.getByTestId('nap-view')).toBeInTheDocument()
    rerender(<ThroughTheNight night={{ date: '2026-12-03', main: main(hrv()), naps: [] }} />)
    expect(screen.queryByTestId('nap-view')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Through the night' })).toBeInTheDocument()
  })
})
