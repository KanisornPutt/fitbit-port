import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SleepQuality7d, SleepSummary } from '../../lib/api'
import { SleepWeekCard } from './SleepWeekCard'
import { groupNights } from './sleepModel'
import { makeQuality } from './qualityFixtures'

const sess = (night: string, score: number | null): SleepSummary => ({
  id: night,
  start_time: `${night}T00:00:00+07:00`,
  end_time: `${night}T07:00:00+07:00`,
  type: null,
  night_date: night,
  duration_minutes: 420,
  asleep_minutes: 400,
  stage_minutes: {},
  segments: [],
  time_to_bed: null,
  time_in_bed_minutes: null,
  full_awakenings: { count: 0, duration_minutes: 0 },
  quality: score == null ? null : makeQuality({ score }),
})

const dates = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']
const q7: SleepQuality7d = {
  avg_score: 76.4,
  nights_scored: 3,
  best: { night_date: '2026-12-10', score: 88 },
  part_pct: { duration: 98, continuity: 70, restoration: 85, depth: 80, regularity: 41 },
  weakest_part: 'regularity',
}

describe('SleepWeekCard', () => {
  const nights = groupNights([sess('2026-12-08', 70), sess('2026-12-09', null), sess('2026-12-10', 88), sess('2026-12-11', 62)])

  it('shows a ring per night, marks the selected one, and selects on tap', () => {
    const onSelect = vi.fn()
    render(<SleepWeekCard dates={dates} nights={nights} selected="2026-12-11" onSelect={onSelect} quality7d={q7} />)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(4)
    expect(buttons[3]).toHaveAttribute('aria-pressed', 'true')
    expect(buttons[0]).toHaveAccessibleName(/Dec 8: score 70, Good/)
    expect(buttons[1]).toHaveAccessibleName(/Dec 9: no score/)
    fireEvent.click(buttons[2])
    expect(onSelect).toHaveBeenCalledWith('2026-12-10')
  })

  it('shows the average, best night, points kept per part and the weakest part', () => {
    render(<SleepWeekCard dates={dates} nights={nights} selected={null} onSelect={() => {}} quality7d={q7} />)
    expect(screen.getByText('7-night average 76')).toBeInTheDocument()
    expect(screen.getByText(/best 88 on/)).toBeInTheDocument()
    expect(screen.getByText(/3 of 4 nights scored/)).toBeInTheDocument()
    expect(screen.getByText('Points kept per part, these 7 nights')).toBeInTheDocument()
    expect(screen.getByText('41%')).toBeInTheDocument()
    expect(screen.getByText(/your weakest part this week is/i)).toHaveTextContent('regularity (41% of its points)')
  })

  it('copes with no score data at all', () => {
    const none = groupNights([sess('2026-12-11', null)])
    render(<SleepWeekCard dates={dates} nights={none} selected={null} onSelect={() => {}} quality7d={null} />)
    expect(screen.getByText(/none of these nights has a score yet/i)).toBeInTheDocument()
    expect(screen.queryByText(/7-night average/)).not.toBeInTheDocument()
  })
})
