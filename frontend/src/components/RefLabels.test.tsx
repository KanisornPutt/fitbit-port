import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { splitRefLabel } from './Chart'
import { RefLabels, spreadLabels } from './RefLabels'

describe('option A reference labels', () => {
  it('keeps far-apart labels on their lines', () => {
    expect(spreadLabels([60, 140], 20, 200)).toEqual([60, 140])
  })

  it('pushes close labels apart around their middle, keeping their order', () => {
    const [goal, avg] = spreadLabels([100, 108], 20, 200)
    expect(avg - goal).toBeGreaterThanOrEqual(28)
    expect((goal + avg) / 2).toBeCloseTo(104)
  })

  it('keeps labels inside the plot', () => {
    const [a, b] = spreadLabels([22, 24], 20, 200)
    expect(a).toBeGreaterThanOrEqual(20)
    expect(b - a).toBeGreaterThanOrEqual(28)
  })

  it('splits a chart label into a name and its value', () => {
    expect(splitRefLabel('28-day avg 63')).toEqual({ name: '28-day avg', value: '63' })
    expect(splitRefLabel('pace 30/day · 210/week')).toEqual({ name: 'pace', value: '30/day' })
    expect(splitRefLabel('goal 8,000')).toEqual({ name: 'goal', value: '8,000' })
  })

  it('draws a name and a value for each line', () => {
    const { getByTestId } = render(
      <svg>
        <RefLabels x={300} top={10} bottom={200} labels={[{ y: 80, name: 'goal', value: '7h', kind: 'goal' }]} />
      </svg>,
    )
    expect(getByTestId('ref-labels')).toHaveTextContent('goal7h')
  })
})
