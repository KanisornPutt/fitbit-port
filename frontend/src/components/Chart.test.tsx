import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { METRIC_COLOR, niceTicks, xTickFormatterFor } from '../lib/chart'
import { TrendChart } from './Chart'

describe('niceTicks', () => {
  it('gives even, round ticks that cover the data', () => {
    expect(niceTicks(54, 62)).toEqual([50, 55, 60, 65])
    expect(niceTicks(0, 13834)).toEqual([0, 5000, 10000, 15000])
    const t = niceTicks(103, 135)
    expect(t[0]).toBeLessThanOrEqual(103)
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(135)
    const steps = t.slice(1).map((v, i) => v - t[i])
    expect(new Set(steps).size).toBe(1)
  })

  it('handles a flat series', () => {
    const t = niceTicks(60, 60)
    expect(t[0]).toBeLessThan(60)
    expect(t[t.length - 1]).toBeGreaterThan(60)
  })
})

describe('xTickFormatterFor', () => {
  it('uses weekdays for a week and short dates beyond', () => {
    expect(xTickFormatterFor(7)('2026-11-29')).toBe('Sun')
    expect(xTickFormatterFor(28)('2026-11-29')).toBe('Nov 29')
    expect(xTickFormatterFor(28, 'weekday')('2026-11-29')).toBe('Sun')
  })
})

describe('TrendChart', () => {
  const data = [
    { date: '2026-11-23', steps: 9000, rhr: 60 },
    { date: '2026-11-24', steps: null, rhr: 61 },
  ]

  it('colours series from the metric tokens', () => {
    expect(METRIC_COLOR.steps.fill).toBe('var(--c-steps)')
    expect(METRIC_COLOR.heart.text).toBe('var(--c-heart-text)')
  })

  it('lists series only when there are several, and always names goal and average lines', () => {
    const { rerender } = render(
      <TrendChart data={data} series={[{ key: 'steps', label: 'Steps', metric: 'steps' }]} unit="steps" ariaLabel="steps" />,
    )
    expect(screen.queryByTestId('chart-legend')).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'steps' })).toHaveTextContent('steps')

    rerender(
      <TrendChart
        data={data}
        series={[{ key: 'steps', label: 'Steps', metric: 'steps', kind: 'bar' }]}
        unit="steps"
        ariaLabel="one"
        goal={{ value: 8000, label: 'goal 8,000' }}
        baseline={{ value: 7000, label: '28-day avg 7,000' }}
      />,
    )
    const single = screen.getByTestId('chart-legend')
    expect(single).toHaveTextContent('goal 8,000')
    expect(single).toHaveTextContent('28-day avg 7,000')
    expect(single).not.toHaveTextContent('Steps')

    rerender(
      <TrendChart
        data={data}
        series={[
          { key: 'steps', label: 'Steps', metric: 'steps', kind: 'bar' },
          { key: 'rhr', label: 'Resting HR', metric: 'heart' },
        ]}
        unit="mixed"
        ariaLabel="two"
        goal={{ value: 8000, label: 'goal 8,000' }}
      />,
    )
    const legend = screen.getByTestId('chart-legend')
    expect(legend).toHaveTextContent('Steps')
    expect(legend).toHaveTextContent('Resting HR')
    expect(legend).toHaveTextContent('goal 8,000')
  })
})
