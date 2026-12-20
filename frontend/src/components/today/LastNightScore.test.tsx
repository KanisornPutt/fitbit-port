import { MemoryRouter } from 'react-router'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SleepSummary, SummarySleep } from '../../lib/api'
import { makeQuality } from '../sleep/qualityFixtures'
import { LastNightCard, napLine } from './LastNightCard'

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
    render(<MemoryRouter><LastNightCard lastNight={night(makeQuality())} latest={null} {...props} /></MemoryRouter>)
    expect(screen.getByRole('img', { name: /sleep score 80 of 100, good/i })).toHaveAttribute('width', '112')
    const line = screen.getByTestId('last-night-score')
    expect(line).toHaveTextContent('Good night')
    expect(line).toHaveTextContent('Most points lost: regularity, and continuity.')
  })

  it('draws no dial or line for a night without a score', () => {
    render(<MemoryRouter><LastNightCard lastNight={night(null)} latest={null} {...props} /></MemoryRouter>)
    expect(screen.queryByTestId('last-night-score')).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /sleep score/i })).not.toBeInTheDocument()
    expect(screen.getByText('Asleep')).toBeInTheDocument()
  })

  it('works with an older API that sends no quality field at all', () => {
    const n = night(undefined)
    delete n.quality
    render(<MemoryRouter><LastNightCard lastNight={n} latest={null} {...props} /></MemoryRouter>)
    expect(screen.queryByTestId('last-night-score')).not.toBeInTheDocument()
  })
})

describe('LastNightCard naps (RN-07)', () => {
  const nap = (start: string, minutes: number) =>
    ({ ...night(null), id: `nap-${start}`, start_time: `2026-12-12T${start}:00+07:00`, duration_minutes: minutes }) as unknown as SleepSummary

  it('adds one muted line for a nap, and none without', () => {
    const { rerender } = render(<MemoryRouter><LastNightCard lastNight={night(null)} latest={null} {...props} /></MemoryRouter>)
    expect(screen.queryByTestId('last-night-naps')).toBeNull()
    rerender(<MemoryRouter><LastNightCard lastNight={night(null)} latest={null} {...props} naps={[nap('14:10', 22)]} /></MemoryRouter>)
    expect(screen.getByTestId('last-night-naps')).toHaveTextContent('Plus a 22m nap at 2:10 PM.')
  })

  it('sums several naps', () => {
    expect(napLine([nap('14:10', 22), nap('17:00', 43)])).toBe('Plus 2 naps, 1h 5m in all.')
    expect(napLine([])).toBeNull()
  })

  it('says nothing about naps when only an older night is shown', () => {
    render(<MemoryRouter><LastNightCard lastNight={null} latest={night(null)} {...props} naps={[nap('14:10', 22)]} /></MemoryRouter>)
    expect(screen.queryByTestId('last-night-naps')).toBeNull()
  })
})
