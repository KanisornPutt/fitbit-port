import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { EarlyWarning } from '../lib/api'
import { EarlyWarningNote, earlyWarningSentence } from './EarlyWarningNote'
import { HealthMonitor } from './today/HealthMonitor'

const w = (level: EarlyWarning['level'], measures: [string, 'above' | 'below'][], nights = 2): EarlyWarning => ({
  level,
  nights,
  since: '2026-12-13',
  measures: measures.map(([metric, direction]) => ({ metric, direction, z: 1.8 })),
})

describe('Early-warning note (0.12.2 REW-04)', () => {
  it('names the measures and their side in plain words', () => {
    expect(earlyWarningSentence(w('watch', [['resting_heart_rate_bpm', 'above'], ['skin_temp_nightly_celsius', 'above']]))).toBe(
      'Resting heart rate and skin temperature have run above your usual for 2 nights in a row.',
    )
    expect(
      earlyWarningSentence(w('strong', [['resting_heart_rate_bpm', 'above'], ['heart_rate_variability_ms', 'below'], ['respiratory_rate_breaths_per_min', 'above']], 3)),
    ).toBe('Resting heart rate and breathing rate have run above your usual, and HRV below it, for 3 nights in a row.')
    expect(earlyWarningSentence(w('watch', [['heart_rate_variability_ms', 'below'], ['oxygen_saturation_avg_pct', 'below']]))).toBe(
      'HRV and SpO₂ have run below your usual for 2 nights in a row.',
    )
  })

  it('shows the level, never a diagnosis, and nothing when off', () => {
    const { rerender } = render(
      <MemoryRouter>
        <EarlyWarningNote warning={w('strong', [['resting_heart_rate_bpm', 'above'], ['skin_temp_nightly_celsius', 'above']], 3)} linkToVitals />
      </MemoryRouter>,
    )
    expect(screen.getByText('Early-warning signal · stronger sign')).toBeInTheDocument()
    expect(screen.getByTestId('early-warning')).toHaveTextContent('can be an early sign of getting run-down or ill')
    expect(screen.getByRole('link', { name: 'See Vitals' })).toHaveAttribute('href', '/vitals')
    rerender(
      <MemoryRouter>
        <EarlyWarningNote warning={null} />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('early-warning')).toBeNull()
  })

  it('sits at the top of the Health monitor only when on', () => {
    const { rerender } = render(
      <MemoryRouter>
        <HealthMonitor vitals={undefined} flags={undefined} earlyWarning={w('watch', [['resting_heart_rate_bpm', 'above'], ['skin_temp_nightly_celsius', 'above']])} />
      </MemoryRouter>,
    )
    expect(screen.getByText('Early-warning signal · worth watching')).toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <HealthMonitor vitals={undefined} flags={undefined} />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('early-warning')).toBeNull()
  })
})
