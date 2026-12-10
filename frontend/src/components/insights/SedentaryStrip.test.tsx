import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Strip } from './SedentaryStrip'

const days = [
  { date: '2026-12-01', value: 500 },
  { date: '2026-12-02', value: 780 },
  { date: '2026-12-03', value: null },
]

describe('sitting streak tooltip', () => {
  it('shows sedentary time and the flag state for the hovered day', () => {
    render(<Strip days={days} threshold={720} streak={1} />)
    const cols = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    expect(cols).toHaveLength(3)
    fireEvent.mouseEnter(cols[0])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Tue, Dec 18h 20m sedentary')
    fireEvent.focus(cols[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('13h sedentaryAt or above the flag line')
    fireEvent.click(cols[2])
    expect(screen.getByRole('tooltip')).toHaveTextContent('No data')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
