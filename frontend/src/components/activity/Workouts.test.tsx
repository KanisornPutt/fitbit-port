import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { Workout } from '../../lib/api'
import { DayDetail } from './DayDetail'
import { WorkoutList, WorkoutRow } from './Workouts'

const run: Workout = {
  id: 'w1',
  start_time: '2026-12-10T17:40:00+07:00',
  end_time: '2026-12-10T18:25:00+07:00',
  exercise_type: 'RUNNING',
  display_name: 'Evening run',
  metrics_summary: { distanceMillimeters: 5200000, caloriesKcal: 410 },
}

describe('workout rows are links to the heart rate (RA-03, D-A7)', () => {
  it('WorkoutRow links to Vitals zoomed to the workout, named after it, with a chevron and a 44px target', () => {
    render(
      <MemoryRouter>
        <ul>
          <WorkoutRow workout={run} maxMinutes={60} />
        </ul>
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: /Evening run/ })
    expect(link).toHaveAttribute('href', '/vitals?day=2026-12-10&from=17:35&to=18:30')
    expect(link.className).toContain('min-h-11')
    expect(link.className).toContain('hover:bg-surface-2')
    expect(link).toHaveTextContent('›')
  })

  it('the Workouts list and the Activity day detail both render linked rows', () => {
    const { unmount } = render(
      <MemoryRouter>
        <WorkoutList workouts={[run]} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Evening run/ })).toHaveAttribute('href', expect.stringContaining('/vitals?day=2026-12-10&from='))
    unmount()
    render(
      <MemoryRouter>
        <DayDetail date="2026-12-10" todayKey="2026-12-16" steps={8000} goal={10000} activeMinutes={30} sedentaryMinutes={300} workouts={[run]} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Evening run/ })).toHaveAttribute('href', '/vitals?day=2026-12-10&from=17:35&to=18:30')
  })
})
