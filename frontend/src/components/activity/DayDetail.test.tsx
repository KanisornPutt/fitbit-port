import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { DayDetail } from './DayDetail'

const props = { todayKey: '2026-12-16', steps: 8000, goal: 10000, activeMinutes: 30, sedentaryMinutes: 300, workouts: [] }

describe('Activity day detail (RD-07)', () => {
  it('links to the heart-rate card on Vitals for the selected day', () => {
    render(
      <MemoryRouter>
        <DayDetail date="2026-12-10" {...props} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Heart rate for this day →' })).toHaveAttribute('href', '/vitals?day=2026-12-10')
  })

  it('also links from a day with no activity, but not from a future day', () => {
    const { rerender } = render(
      <MemoryRouter>
        <DayDetail date="2026-12-09" {...props} steps={undefined} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Heart rate for this day/ })).toHaveAttribute('href', '/vitals?day=2026-12-09')
    rerender(
      <MemoryRouter>
        <DayDetail date="2026-12-20" {...props} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: /Heart rate for this day/ })).not.toBeInTheDocument()
  })
})
