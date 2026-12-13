import { render, screen } from '@testing-library/react'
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
