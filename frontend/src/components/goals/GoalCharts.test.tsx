import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GoalHistory } from './GoalHistory'
import { WeeklyProgress } from './WeeklyProgress'

describe('Goals chart tooltips', () => {
  it('GoalHistory shows a day value and status on hover, one Tab stop, arrows move', () => {
    const days = [
      { date: '2026-12-08', value: 9000, met: true, today: false },
      { date: '2026-12-09', value: 5000, met: false, today: false },
      { date: '2026-12-10', value: 1000, met: null, today: true },
    ]
    render(<GoalHistory stats={{ days, judged: 2, met: 1, streak: 0 }} target={8000} family="steps" unit="steps" digits={0} zeroBased />)
    const bars = screen.getAllByRole('img')
    expect(bars).toHaveLength(3)
    expect(bars.filter((b) => b.tabIndex === 0)).toHaveLength(1)
    fireEvent.mouseEnter(bars[1])
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('5,000 steps')
    expect(tip).toHaveTextContent('Short of goal')
    fireEvent.focus(bars[0])
    fireEvent.keyDown(bars[0], { key: 'ArrowRight' })
    expect(document.activeElement).toBe(bars[1])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('WeeklyProgress shows each day, upcoming days included', () => {
    const daily = [
      { date: '2026-12-07', value: 30 },
      { date: '2026-12-08', value: 10 },
      { date: '2026-12-09', value: null },
      { date: '2026-12-10', value: null },
      { date: '2026-12-11', value: null },
      { date: '2026-12-12', value: null },
      { date: '2026-12-13', value: null },
    ]
    render(<WeeklyProgress daily={daily} target={150} unit="min / week" family="main" todayKey="2026-12-09" duration />)
    const bars = screen.getAllByRole('img')
    fireEvent.mouseEnter(bars[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('30m')
    fireEvent.mouseLeave(bars[0])
    fireEvent.mouseEnter(bars[5])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Upcoming')
  })
})
