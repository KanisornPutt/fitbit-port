import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { HeartLoadTile } from './HeartLoadTile'
import { MONDAYS, makeWeek } from './testFixtures'

const show = (week: ReturnType<typeof makeWeek>) =>
  render(
    <MemoryRouter>
      <HeartLoadTile week={week} today={week.days[3].date} />
    </MemoryRouter>,
  )

describe('HeartLoadTile (Today)', () => {
  it('shows the %, the total "of N usual · N to go", the heading-for chip and links to the Activity card', () => {
    show(makeWeek(MONDAYS[7], { total: 248, target: 400, partial: true, to_go: 152, days_left: 3 })) // 62%
    expect(screen.getByText('Heart load · this week')).toBeInTheDocument()
    expect(screen.getByText('62%')).toBeInTheDocument()
    expect(screen.getByText('248')).toBeInTheDocument()
    expect(screen.getByText(/usual · 152 to go/)).toBeInTheDocument()
    expect(screen.getByTestId('hl-chip')).toHaveTextContent('Heading for: Under your usual')
    expect(screen.getByTestId('hl-tile')).toHaveAttribute('href', '/activity#heart-load')
  })

  it('uses the heart-load colour (plum) for the ring, not the status colour', () => {
    show(makeWeek(MONDAYS[7], { total: 248, target: 400, partial: true }))
    expect(screen.getByTestId('hl-lap1').getAttribute('stroke')).toBe('var(--c-load)')
  })

  it('one lap up to 100%', () => {
    show(makeWeek(MONDAYS[7], { total: 300, target: 400, partial: true })) // 75%
    expect(screen.getByTestId('hl-lap1').getAttribute('data-fraction')).toBe('0.750')
    expect(screen.queryByTestId('hl-lap2')).toBeNull()
  })

  it('a darker second lap above 100%', () => {
    show(makeWeek(MONDAYS[7], { total: 520, target: 400, partial: true })) // 130%
    expect(screen.getByTestId('hl-lap1').getAttribute('data-fraction')).toBe('1.000')
    expect(screen.getByTestId('hl-lap2').getAttribute('data-fraction')).toBe('0.300')
    expect(screen.getByTestId('hl-lap2').getAttribute('stroke')).toMatch(/color-mix.*var\(--fg\)/)
    expect(screen.getByTestId('hl-chip')).toHaveTextContent('Heading for: Building fitness')
  })

  it('says the target comes later when there is none', () => {
    show(makeWeek(MONDAYS[7], { total: 100, target: null, partial: true }))
    expect(screen.getByText('Target after 3 full weeks')).toBeInTheDocument()
    expect(screen.queryByTestId('hl-chip')).toBeNull()
    expect(screen.queryByTestId('hl-lap1')).toBeNull()
  })
})
