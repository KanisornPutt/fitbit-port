import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SleepSummary } from '../../lib/api'
import { WeekChart } from './WeekChart'
import { groupNights } from './sleepModel'

const sess = (id: string, night: string, minutes: number, stages: Record<string, number> = {}): SleepSummary => ({
  id,
  start_time: `${night}T00:00:00+07:00`,
  end_time: `${night}T07:00:00+07:00`,
  type: null,
  night_date: night,
  duration_minutes: minutes,
  asleep_minutes: null,
  stage_minutes: stages,
  segments: [],
  time_to_bed: null,
  time_in_bed_minutes: null,
  interruptions: { count: 0, duration_minutes: 0 },
})

describe('sleep WeekChart tooltip', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 })
  })

  it('lists the night, the nap and every stage for the hovered day, and says when a night is not synced', () => {
    const nights = groupNights([sess('a', '2026-12-08', 420, { DEEP: 60, LIGHT: 300, REM: 60 }), sess('n', '2026-12-08', 40)])
    render(<WeekChart dates={['2026-12-07', '2026-12-08']} nights={nights} goal={480} average={420} />)
    const cols = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    fireEvent.mouseEnter(cols[1])
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Tue, Dec 8')
    expect(tip).toHaveTextContent('Night asleep : 7h')
    expect(tip).toHaveTextContent('Nap : 40m')
    expect(tip).toHaveTextContent('Deep : 1h')
    expect(tip).toHaveTextContent('Light : 5h')
    fireEvent.focus(cols[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Not synced')
    fireEvent.click(cols[1])
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
