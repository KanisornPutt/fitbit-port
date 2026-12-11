import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SummarySleep } from '../../lib/api'
import { makeQuality } from '../sleep/qualityFixtures'
import { LastNightCard } from './LastNightCard'

const night = (quality: SummarySleep['quality']): SummarySleep => ({
  id: 'n',
  start_time: '2026-12-11T23:56:00+07:00',
  end_time: '2026-12-12T07:00:00+07:00',
  night_date: '2026-12-12',
  type: null,
  duration_minutes: 424,
  asleep_minutes: 400,
  time_to_bed: '2026-12-11T23:56:00+07:00',
  time_in_bed_minutes: 424,
  stage_minutes: { DEEP: 60, LIGHT: 250, REM: 90 },
  segments: [],
  quality,
})
const props = { goalMinutes: 480, today: '2026-12-12' }

describe('LastNightCard score (release 0.11)', () => {
  it('shows the five-part dial, the band chip and what cost the most points', () => {
    render(<LastNightCard lastNight={night(makeQuality())} latest={null} {...props} />)
    expect(screen.getByRole('img', { name: /sleep score 80 of 100, good/i })).toHaveAttribute('width', '112')
    const line = screen.getByTestId('last-night-score')
    expect(line).toHaveTextContent('Good night')
    expect(line).toHaveTextContent('Most points lost: regularity, and continuity.')
  })

  it('draws no dial or line for a night without a score', () => {
    render(<LastNightCard lastNight={night(null)} latest={null} {...props} />)
    expect(screen.queryByTestId('last-night-score')).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /sleep score/i })).not.toBeInTheDocument()
    expect(screen.getByText('Asleep')).toBeInTheDocument()
  })

  it('works with an older API that sends no quality field at all', () => {
    const n = night(undefined)
    delete n.quality
    render(<LastNightCard lastNight={n} latest={null} {...props} />)
    expect(screen.queryByTestId('last-night-score')).not.toBeInTheDocument()
  })
})
