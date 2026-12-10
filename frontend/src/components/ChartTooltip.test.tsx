import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { barAnchor, useChartTip } from './ChartTooltip'

function Demo({ label = 'A' }: { label?: string }) {
  const items = [0, 1, 2].map((i) => ({ anchor: barAnchor(10 * i, 20, 40, 8), content: { title: `Day ${i}`, rows: [{ label, value: `${i} steps` }] } }))
  const [tipRef, tip] = useChartTip(items)
  return (
    <div ref={tipRef} className="relative">
      <svg role="group" aria-label="demo">
        {items.map((_, i) => (
          <rect key={i} width={5} height={5} data-testid={`r${i}`} {...tip.bind(i)} />
        ))}
      </svg>
      {tip.node}
      <button>outside</button>
    </div>
  )
}

describe('useChartTip', () => {
  it('shows every row with a title on hover and hides on leave', () => {
    render(<Demo />)
    fireEvent.mouseEnter(screen.getByTestId('r1'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 1')
    expect(screen.getByRole('tooltip')).toHaveTextContent('A : 1 steps')
    fireEvent.mouseLeave(screen.getByTestId('r1'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows on focus, moves with the arrow keys, and has one Tab stop', () => {
    render(<Demo />)
    expect(screen.getByTestId('r0')).toHaveAttribute('tabindex', '0')
    expect(screen.getByTestId('r1')).toHaveAttribute('tabindex', '-1')
    fireEvent.focus(screen.getByTestId('r0'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 0')
    fireEvent.keyDown(screen.getByTestId('r0'), { key: 'ArrowRight' })
    expect(screen.getByTestId('r1')).toHaveFocus()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 1')
    fireEvent.keyDown(screen.getByTestId('r1'), { key: 'End' })
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 2')
    fireEvent.keyDown(screen.getByTestId('r2'), { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('a tap shows it and a tap elsewhere hides it', () => {
    render(<Demo />)
    fireEvent.click(screen.getByTestId('r2'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Day 2')
    act(() => {
      fireEvent.pointerDown(screen.getByText('outside'))
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
