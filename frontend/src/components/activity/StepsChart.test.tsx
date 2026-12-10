import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { StepsChart } from './StepsChart'

const points = [
  { date: '2026-12-07', value: 9120 },
  { date: '2026-12-08', value: null },
  { date: '2026-12-09', value: 4310 },
]

describe('StepsChart tooltip', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 })
  })

  it('shows the steps with the day on hover and focus', () => {
    render(<StepsChart points={points} goal={8000} todayKey="2026-12-09" />)
    const bars = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    expect(bars).toHaveLength(3)
    fireEvent.mouseEnter(bars[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Mon, Dec 79,120 steps')
    fireEvent.mouseLeave(bars[0])
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focus(bars[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('No data')
    fireEvent.click(bars[2])
    expect(screen.getByRole('tooltip')).toHaveTextContent('4,310 steps so far')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
