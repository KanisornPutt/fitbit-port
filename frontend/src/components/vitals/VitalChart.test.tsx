import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { VitalChart } from './VitalChart'

const points = [
  { date: '2026-12-01', value: 58 },
  { date: '2026-12-02', value: 61.4 },
  { date: '2026-12-03', value: 66 },
]
const props = {
  points,
  start: '2026-12-01',
  end: '2026-12-03',
  unit: 'bpm',
  digits: 0,
  color: 'var(--c-heart-text)',
  bandColor: 'var(--band-heart)',
  band: { low: 55, high: 62 },
  outsideDates: ['2026-12-03'],
  flagged: true,
  direction: 'above' as const,
  ariaLabel: 'Resting heart rate',
}

describe('VitalChart tooltip', () => {
  it('shows value, unit and day on hover, focus and tap, and flags out-of-range nights', () => {
    render(<VitalChart {...props} />)
    const pts = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    expect(pts).toHaveLength(3)
    fireEvent.mouseEnter(pts[1])
    expect(screen.getByRole('tooltip')).toHaveTextContent('Wed, Dec 261 bpm')
    fireEvent.mouseLeave(pts[1])
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focus(pts[2])
    expect(screen.getByRole('tooltip')).toHaveTextContent('66 bpmAbove your usual range')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('adds the 7-day average and normal range for HRV', () => {
    render(
      <VitalChart
        {...props}
        unit="ms"
        band={null}
        outsideDates={[]}
        trend={{ avg: [{ date: '2026-12-02', value: 60 }], range: [{ date: '2026-12-02', low: 50, high: 70 }] }}
      />,
    )
    const pts = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    fireEvent.mouseEnter(pts[1])
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Night : 61 ms')
    expect(tip).toHaveTextContent('7-day average : 60 ms')
    expect(tip).toHaveTextContent('Normal range : 50 to 70 ms')
  })
})

describe('VitalChart early-warning nights (0.12.2 REW-05)', () => {
  it('shades only the signal nights in range and names them in the tooltip', () => {
    const { container } = render(<VitalChart {...props} signalDates={['2026-11-20', '2026-12-02', '2026-12-03']} />)
    const cols = [...container.querySelectorAll('[data-signal]')].map((el) => el.getAttribute('data-signal'))
    expect(cols).toEqual(['2026-12-02', '2026-12-03'])
    const pts = screen.getAllByRole('img').filter((el) => el.hasAttribute('data-tip-item'))
    fireEvent.mouseEnter(pts[1])
    expect(screen.getByText('Early-warning signal on')).toBeInTheDocument()
  })

  it('draws nothing without signal nights', () => {
    const { container } = render(<VitalChart {...props} />)
    expect(container.querySelector('[data-signal]')).toBeNull()
  })
})
